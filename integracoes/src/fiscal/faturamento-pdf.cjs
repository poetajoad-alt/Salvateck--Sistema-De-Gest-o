"use strict";
const PDFDocument = require("pdfkit");
const { validarParcelamento } = require("../../dominio/cobrancas.cjs");
const navy="#0E3861", gold="#C99930", gray="#505962";
const moeda=n=>new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"}).format(n/100);
const data=s=>s.split("-").reverse().join("/");
async function gerarDemonstrativoTeste(d, logo) {
  if (!d || !["pix","boleto"].includes(d.metodo)) throw new Error("Método inválido");
  const parcelas=validarParcelamento(d.totalCentavos,d.parcelas);
  if(d.metodo==="pix" && parcelas.length!==1) throw new Error("PIX exige uma parcela");
  for(const k of ["numero","emissao","competencia","prestador","tomador","descricao"])
    if(typeof d[k]!=="string" || !d[k].trim() || d[k].length>12000) throw new Error("Campo inválido: "+k);
  if(!Number.isSafeInteger(d.brutoCentavos)||d.brutoCentavos<d.totalCentavos) throw new Error("Valor bruto inválido");
  const doc=new PDFDocument({size:"A4",margin:40,bufferPages:true,info:{Title:"Demonstrativo de faturamento - TESTE"}});
  const chunks=[]; const resultado=new Promise((resolve,reject)=>{doc.on("data",c=>chunks.push(c));doc.on("end",()=>resolve(Buffer.concat(chunks)));doc.on("error",reject);});
  const w=515;
  const texto=(s,size=10,bold=false,color=navy)=>doc.font(bold?"Helvetica-Bold":"Helvetica").fontSize(size).fillColor(color).text(s,{width:w});
  const espaco=h=>{if(doc.y+h>750)doc.addPage();};
  const secao=s=>{espaco(65);doc.moveDown(.6);doc.strokeColor(gold).moveTo(40,doc.y).lineTo(555,doc.y).stroke();doc.moveDown(.4);texto(s,13,true);doc.moveDown(.3);};
  if(logo)doc.image(logo,40,40,{fit:[85,85]});
  doc.y=48;doc.x=140;doc.font("Helvetica-Bold").fontSize(20).fillColor(navy).text("DEMONSTRATIVO DE\nFATURAMENTO",{width:415});doc.fontSize(10).text("Documento complementar à NFS-e",{width:415});doc.x=40;doc.y=Math.max(doc.y+18,130);
  texto("AMBIENTE DE TESTE — SEM VALIDADE PARA PAGAMENTO",11,true,gold);
  doc.moveDown(.6);texto("NFS-e: "+d.numero+"    |    Emissão: "+data(d.emissao)+"    |    Competência: "+d.competencia,10,true);
  secao("Prestador de serviços");texto(d.prestador);
  secao("Tomador de serviços");texto(d.tomador);
  secao("01 / Serviços prestados");texto(d.descricao);
  secao("02 / Valores do serviço");texto("Valor dos serviços: "+moeda(d.brutoCentavos));texto("Valor da cobrança de teste: "+moeda(d.totalCentavos),15,true);
  secao("03 / Condições de pagamento");texto((d.metodo==="pix"?"PIX à vista":"Boleto — "+parcelas.length+" parcela(s)")+" | "+(d.provedor==="sicoob"?"Sicoob":"Asaas"),11,true);
  for(const p of parcelas){espaco(28);texto(String(p.numero).padStart(2,"0")+" / "+String(parcelas.length).padStart(2,"0")+"     "+data(p.vencimento)+"     "+moeda(p.valorCentavos));}
  texto("QR Code e documentos bancários indisponíveis neste teste.",10,false,gray);
  secao("04 / Consulta da nota fiscal oficial");texto("Portal Nacional da NFS-e: www.nfse.gov.br");texto("Chave e QR fiscal disponíveis após validação da nota oficial.",10,false,gray);
  const range=doc.bufferedPageRange();
  for(let i=range.start;i<range.start+range.count;i++){doc.switchToPage(i);doc.font("Helvetica").fontSize(8).fillColor(gray).text("TESTE • Não substitui a NFS-e oficial nem comprova pagamento. | "+(i+1)+"/"+range.count,40,775,{width:w,lineBreak:false});}
  doc.end();return resultado;
}
module.exports={gerarDemonstrativoTeste};
