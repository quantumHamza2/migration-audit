(function (root) {
  'use strict';
  const LIMIT = 5000;
  function parseCSV(input, onRecord) {
    if (typeof input !== 'string') throw new Error('Choose a UTF-8 CSV text file.');
    if (new TextEncoder().encode(input).length > 10 * 1024 * 1024) throw new Error('Export exceeds the 10 MB limit.');
    if (input.includes('\u0000')) throw new Error('This file is not UTF-8 CSV. Re-export using UTF-8 encoding.');
    const text = input.replace(/^\uFEFF/, '');
    if (!text.trim()) throw new Error('This CSV is empty. Choose a full product export.');
    const rows = []; let row = [], field = '', quoted = false, closed = false;
    let positions = [], start = 0;
    function cell(end) { if (onRecord) positions.push([start,end]); start = end + 1; row.push(field); field = ''; closed = false; }
    function record(end) { cell(end); if (row.some(v => v.trim())) { if (onRecord) onRecord(rows.length,positions); rows.push(row); } positions = []; row = []; if (rows.length > LIMIT + 1) throw new Error('This release supports up to 5,000 data records per file.'); }
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else { quoted = false; closed = true; } }
        else field += c;
      } else if (c === ',') cell(i);
      else if (c === '\n' || c === '\r') { record(i); if (c === '\r' && text[i + 1] === '\n') i++; start = i + 1; }
      else if (c === '"') { if (field || closed) throw new Error('Malformed CSV: unexpected quote. Re-export as UTF-8 comma-separated CSV.'); quoted = true; }
      else { if (closed) throw new Error('Malformed CSV: text after a closing quote.'); field += c; }
    }
    if (quoted) throw new Error('Malformed CSV: an unfinished quoted field.');
    if (row.length || field || closed) record(text.length);
    if (!rows.length) throw new Error('This CSV has no usable records.');
    const headers = rows.shift().map(h => h.trim());
    if (headers.some(h => !h) || new Set(headers).size !== headers.length) throw new Error('CSV headers must be nonempty and unique.');
    if (rows.length > LIMIT) throw new Error('This prototype supports up to 5,000 data records per file.');
    if (!rows.length) throw new Error('The CSV contains headers but no data records.');
    const records = rows.map((values, i) => {
      if (values.length !== headers.length) throw new Error(`CSV data record ${i + 1} has ${values.length} fields; expected ${headers.length}.`);
      return { record: i + 1, data: Object.fromEntries(headers.map((h, n) => [h, values[n].trim()])) };
    });
    return { headers, records };
  }
  function column(headers, names, required = false) {
    const found = names.filter(n => headers.includes(n));
    if (found.length > 1) throw new Error(`Both ${found.join(' and ')} are present. Keep one column for this field.`);
    if (!found.length && required) throw new Error(`Missing required column: ${names.join(' or ')}. Use an unmodified product export.`);
    return found[0];
  }
  function decimal(value) {
    if (!/^\d+(\.\d+)?$/.test(value)) return null;
    const [whole, fraction = ''] = value.split('.');
    return whole.replace(/^0+(?=\d)/, '') + (fraction.replace(/0+$/, '') ? '.' + fraction.replace(/0+$/, '') : '');
  }
  const flatFields = {
    sku: ['SKU', 'Product Code/SKU', 'Variant SKU'], title: ['Name', 'Item Name', 'Product Name', 'Title'],
    price: ['Price', 'Regular price', 'Variant Price'], sale: ['Sale price', 'special_price'],
    published: ['Published', 'Is Visible']
  };
  function detect(headers) {
    if (headers.includes('Type') && headers.includes('Regular price')) return 'WooCommerce';
    if (headers.includes('Handle') || headers.includes('URL handle')) return 'Shopify';
    if (headers.includes('product_type') && headers.includes('sku')) return 'Adobe Commerce';
    if (headers.includes('Item Name') && headers.includes('Variation Name')) return 'Square';
    return 'Custom catalog';
  }
  function suggest(headers) {
    return Object.fromEntries(Object.entries(flatFields).map(([field, aliases]) => {
      const matches = headers.filter(h => aliases.some(a => a.toLowerCase() === h.toLowerCase()));
      return [field, matches.length === 1 ? matches[0] : ''];
    }));
  }
  function flatCatalog(headers, records, side, platform, mapping) {
    const keys = mapping || suggest(headers);
    if (!keys.sku || !headers.includes(keys.sku)) throw Error('Select the column containing your product SKUs.');
    const selected = Object.keys(flatFields).map(key => keys[key]).filter(Boolean);
    if (selected.some(h => !headers.includes(h)) || new Set(selected).size !== selected.length)
      throw Error('Choose a different existing column for each catalog field.');
    const skipped = [], items = [];
    for (const {record, data} of records) {
      if (platform === 'Adobe Commerce' && (data.store_view_code || !['simple','virtual','downloadable'].includes(data.product_type))) {
        skipped.push({record,reason:'Only default store view, individual product records are compared.'}); continue;
      }
      const get = field => keys[field] ? data[keys[field]] : '';
      items.push({record,side,sku:get('sku'),title:[get('title'),platform === 'Square' ? data['Variation Name'] : ''].filter(Boolean).join(' / '),
        price:get('price'),sale:get('sale'),published:get('published'),status:'',handle:''});
    }
    if (!items.length) throw Error('This export contains no supported product rows.');
    return {platform,keys,items,skipped,total:records.length,publicationAvailable:!!keys.published,statusAvailable:false};
  }
  function visibility(item, platform) {
    const value = item.published.toLowerCase();
    if (platform === 'Shopify') {
      if (value === 'false' || ['draft','archived'].includes(item.status.toLowerCase())) return false;
      return value === 'true' && item.status.toLowerCase() === 'active' ? true : null;
    }
    if (['true','1','yes'].includes(value)) return true;
    if (['false','0','no','-1'].includes(value)) return false;
    return null;
  }
  function normalize(csv, side, layout) {
    if (!['source', 'target'].includes(side)) throw new Error('Unknown export type.');
    const { headers, records } = parseCSV(csv);
    const platform = layout ? (layout.format === 'mapped' ? 'Custom catalog' : detect(headers)) : (side === 'source' ? 'WooCommerce' : 'Shopify');
    if (!['WooCommerce','Shopify'].includes(platform)) return flatCatalog(headers, records, side, platform, layout?.mapping);
    const woo = platform === 'WooCommerce';
    const keys = {
      sku: column(headers, woo ? ['SKU'] : ['SKU', 'Variant SKU'], true),
      title: column(headers, woo ? ['Name'] : ['Title'], true),
      price: column(headers, woo ? ['Regular price'] : ['Price', 'Variant Price'], true),
      published: column(headers, woo ? ['Published'] : ['Published on online store', 'Published']),
      type: woo ? column(headers, ['Type'], true) : null,
      handle: woo ? null : column(headers, ['URL handle', 'Handle'], true),
      sale: woo ? column(headers, ['Sale price']) : null,
      status: woo ? null : column(headers, ['Status']),
      image: woo ? null : column(headers, ['Product image URL', 'Image Src'])
    };
    const items = [], skipped = [];
    const products = new Map();
    if (!woo) for (const r of records) {
      const handle = r.data[keys.handle];
      if (!handle) throw new Error(`Shopify data record ${r.record} is missing its handle.`);
      const meta = products.get(handle) || { title: '', published: '', status: '' };
      for (const name of ['title', 'published', 'status']) {
        const value = keys[name] ? r.data[keys[name]] || '' : '';
        if (value && meta[name] && value !== meta[name]) throw new Error(`Conflicting ${name} values for Shopify handle “${handle}”.`);
        if (value) meta[name] = value;
      }
      products.set(handle, meta);
    }
    for (const r of records) {
      const d = r.data;
      const get = name => keys[name] ? d[keys[name]] || '' : '';
      if (woo) {
        const types = get('type').split(',').map(t => t.trim());
        if (!types.includes('simple') && !types.includes('variation')) {
          skipped.push({ record: r.record, reason: `Product type “${get('type') || 'blank'}” is outside simple/variation scope.` }); continue;
        }
      } else {
        const imageOnly = get('image') && !get('sku') && !get('price') && !get('title') && !['Option1 value', 'Option2 value', 'Option3 value'].some(k => d[k]);
        if (imageOnly) { skipped.push({ record: r.record, reason: 'Additional image record; not a variant.' }); continue; }
      }
      const meta = woo ? null : products.get(get('handle'));
      items.push({ side, record: r.record, sku: get('sku'), title: meta?.title || get('title'), price: get('price'), sale: get('sale'), published: meta ? meta.published : get('published'), status: meta?.status || '', handle: get('handle') });
    }
    if (!items.length) throw new Error(`${woo ? 'WooCommerce' : 'Shopify'} export has no supported product records. Choose a complete product export.`);
    return { platform, keys, items, skipped, total: records.length, publicationAvailable: !!keys.published, statusAvailable: !!keys.status };
  }
  function audit(sourceText, targetText, options = {}) {
    const source = normalize(sourceText, 'source', options.sourceLayout), target = normalize(targetText, 'target', options.targetLayout);
    const findings = []; let matched = 0, priceChecked = 0, publicationChecked = 0;
    const push = (kind, code, title, message, sku, a = [], b = []) => findings.push({ id: `finding-${findings.length + 1}`, kind, code, title, message, sku, source: a, target: b, disposition: 'open', note: '' });
    const index = items => {
      const map = new Map();
      for (const item of items) {
        if (!item.sku) { push('review', 'blank-sku', 'Missing SKU', 'Cannot safely match this record. Add a stable SKU or compare it manually.', '', item.side === 'source' ? [item] : [], item.side === 'target' ? [item] : []); continue; }
        if (!map.has(item.sku)) map.set(item.sku, []);
        map.get(item.sku).push(item);
      }
      return map;
    };
    const aIndex = index(source.items), bIndex = index(target.items);
    const ambiguous = new Set();
    for (const sku of new Set([...aIndex.keys(), ...bIndex.keys()])) {
      const a = aIndex.get(sku) || [], b = bIndex.get(sku) || [];
      if (a.length > 1 || b.length > 1) { ambiguous.add(sku); push('review', 'duplicate-sku', 'Duplicate SKU', 'Multiple records use this SKU. Field comparisons are blocked until the match is unambiguous.', sku, a, b); }
    }
    for (const [sku, a] of aIndex) {
      if (ambiguous.has(sku)) continue;
      const b = bIndex.get(sku);
      if (!b) { push('review', 'source-only', 'Source SKU not found', 'No exact SKU match in the destination export. Check for a changed SKU, intentionally excluded item, or incomplete export before calling this a missing product.', sku, a); continue; }
      matched++;
      const s = a[0], t = b[0];
      if (options.sameBasis) {
        if (s.sale !== '' || t.sale !== '') push('review', 'sale-price', 'Sale price needs review', 'A sale price appears in the exports. Check the promotion dates and the intended selling price before changing either value.', sku, a, b);
        else if (decimal(s.price) === null || decimal(t.price) === null) push('review', 'invalid-price', 'Price cannot be compared', 'One price is empty or not a nonnegative decimal. Currency symbols, thousands separators and decimal commas are not supported.', sku, a, b);
        else { priceChecked++; if (decimal(s.price) !== decimal(t.price)) push('difference', 'price-change', 'Price changed', 'The same SKU has two different prices. Check your price list and correct the destination if the change was unintended.', sku, a, b); }
      }
      if (visibility(s, source.platform) === true) {
        const visible = visibility(t, target.platform);
        if (visible === null) push('review', 'publication-unknown', 'Visibility needs confirmation', 'The original item was published. Check the destination sales channel because its export does not confirm visibility.', sku, a, b);
        else {
          publicationChecked++;
          if (!visible) push('difference', 'publication-change', 'Previously published item is hidden', 'Check whether the item should be available at launch. If so, enable it in the destination sales channel.', sku, a, b);
        }
      }
    }
    for (const [sku, b] of bIndex) if (!aIndex.has(sku) && !ambiguous.has(sku)) push('review', 'target-only', 'Destination-only SKU', 'This SKU appears only in the destination export. It may be new or renamed; review the intended catalog changes.', sku, [], b);
    return { version: '0.2.0', created: new Date().toISOString(), demo: !!options.demo, sameBasis: !!options.sameBasis, sourceName: options.sourceName || 'WooCommerce export', targetName: options.targetName || 'Shopify export', source, target, matched, priceChecked, publicationChecked, findings };
  }
  const api = { parseCSV, decimal, detect, suggest, normalize, visibility, audit };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MigrationAudit = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
