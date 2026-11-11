(function (root) {
  const demo = {
    source: `ID,Type,SKU,Name,Published,Regular price,Sale price
100,variable,SHIRT,Everyday shirt,1,,
101,variation,SHIRT-BL-S,Everyday shirt / Blue / S,1,49,
102,variation,SHIRT-BL-M,Everyday shirt / Blue / M,1,49,
103,variation,SHIRT-BL-L,Everyday shirt / Blue / L,1,49,
200,simple,TOTE-01,Canvas tote,1,24,
300,simple,CAP-01,Weekend cap,1,32,
400,simple,SOCK-01,Everyday socks,1,12,
500,simple,,Studio scarf,1,38,
600,simple,JACKET-01,Utility jacket,1,120,95
700,simple,MUG-01,Studio mug,1,18,`,
    target: `Handle,Title,Published,Variant SKU,Variant Price,Option1 value,Status,Image Src
everyday-shirt,Everyday shirt,true,SHIRT-BL-S,49,Small,active,
everyday-shirt,,,SHIRT-BL-M,49,Medium,,
canvas-tote,Canvas tote,true,TOTE-01,240,Default Title,active,
weekend-cap,Weekend cap,false,CAP-01,32,Default Title,draft,
everyday-socks,Everyday socks,true,SOCK-01,12,Default Title,active,
everyday-socks-2,Everyday socks duplicate,true,SOCK-01,12,Default Title,active,
utility-jacket,Utility jacket,true,JACKET-01,95,Default Title,active,
studio-mug,Studio mug,true,MUG-01,18.00,Default Title,active,
studio-mug,,,,,,,https://example.invalid/mug-detail.jpg`
  };
  demo.fixedTarget = demo.target.replace('TOTE-01,240,', 'TOTE-01,24,').replace('weekend-cap,Weekend cap,false,CAP-01,32,Default Title,draft,', 'weekend-cap,Weekend cap,true,CAP-01,32,Default Title,active,');
  if (typeof module !== 'undefined' && module.exports) module.exports = demo;
  else root.AuditDemo = demo;
})(typeof globalThis !== 'undefined' ? globalThis : this);
