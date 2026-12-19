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
  const x=40,w=515, bottom=750, pale="#F1F4F7";
  let y=40;
  const font=(size,bold=false,color=navy)=>doc.font(bold?"Helvetica-Bold":"Helvetica").fontSize(size).fillColor(color);
  const h=(s,width,size=10,bold=false)=>{font(size,bold);return doc.heightOfString(s,{width,lineGap:2});};
  const t=(s,xx,yy,width,size=10,bold=false,color=navy,align="left")=>{font(size,bold,color);doc.text(s,xx,yy,{width,align,lineGap:2});};
  const rect=(xx,yy,ww,hh,color)=>doc.rect(xx,yy,ww,hh).fill(color);
  const page=()=>{doc.addPage();y=48;t("SALVATECK  /  DEMONSTRATIVO DE FATURAMENTO — TESTE",x,y,w,10,true);y+=28;};
  const ensure=hh=>{if(y+hh>bottom)page();};
  const section=(s,need=30)=>{ensure(26+need);t(s,x,y,w,12,true);y+=18;rect(x,y,w,1,gold);y+=9;};
  const para=(s)=>{for(const word of s.split(/\n/)){let rest=word;while(rest.length){let lo=1,hi=rest.length;while(lo<hi){const mid=Math.ceil((lo+hi)/2);if(h(rest.slice(0,mid),w,10)<=bottom-y)lo=mid;else hi=mid-1;}if(h(rest.slice(0,lo),w,10)>bottom-y){page();continue;}let n=lo;if(n<rest.length){const cut=rest.lastIndexOf(" ",n-1);if(cut>0)n=cut+1;}const part=rest.slice(0,n);t(part,x,y,w,10);y+=h(part,w,10)+4;rest=rest.slice(n);if(rest.length)page();} }y+=6;};
  if(logo)doc.image(logo,x,40,{fit:[108,72],align:"center",valign:"center"});
  t("DEMONSTRATIVO DE\nFATURAMENTO",165,42,390,21,true);
  t("Documento complementar à NFS-e",165,98,390,10,false,gray);
  rect(x,120,w,3,gold);
  rect(x,130,w,21,"#FFF3D8");t("AMBIENTE DE TESTE — SEM VALIDADE PARA PAGAMENTO",x+8,136,w-16,9,true,navy,"center");
  y=160;
  const cells=[["NFS-e DE REFERÊNCIA",d.numero],["EMISSÃO",data(d.emissao)],["COMPETÊNCIA",d.competencia]];
  const cw=w/3;
  const mh=Math.max(...cells.map(c=>h(c[1],cw-16,11,true)));
  rect(x,y,w,27+mh,pale);
  cells.forEach((c,i)=>{t(c[0],x+i*cw+8,y+7,cw-16,8,true,gray);t(c[1],x+i*cw+8,y+20,cw-16,11,true);});y+=39+mh;
  const pw=(w-12)/2;
  const ph=Math.max(h(d.prestador,pw-16),h(d.tomador,pw-16))+30;
  if(ph<180){ensure(ph+10);[["PRESTADOR DE SERVIÇOS",d.prestador],["TOMADOR DE SERVIÇOS",d.tomador]].forEach((c,i)=>{const xx=x+i*(pw+12);rect(xx,y,pw,ph,pale);t(c[0],xx+8,y+8,pw-16,8,true,gray);t(c[1],xx+8,y+22,pw-16,10,true);});y+=ph+14;}else{section("Prestador de serviços");para(d.prestador);section("Tomador de serviços");para(d.tomador);}
  section("01 / Serviços prestados");para(d.descricao);
  section("02 / Valores do serviço",54);
  for(const [label,value,total] of [["Valor dos serviços",d.brutoCentavos,false],["Valor da cobrança de teste",d.totalCentavos,true]]){rect(x,y,w,23,total?navy:pale);t(label,x+9,y+6,300,10,total,total?"#FFFFFF":navy);t(moeda(value),x+310,y+5,w-320,11,true,total?"#FFFFFF":navy,"right");y+=23;}y+=12;
  section("03 / Condições de pagamento",d.metodo==="pix"?82:48);
  const provider=d.provedor==="sicoob"?"Sicoob":"Asaas";
  const placeholder=(xx,yy,label)=>{doc.rect(xx,yy,68,68).strokeColor("#AAB4BF").stroke();t(label,xx+4,yy+23,60,8,true,gray,"center");};
  if(d.metodo==="pix"){placeholder(x,y,"QR PIX\nTESTE");t("PIX à vista | "+provider,x+82,y+1,w-82,11,true);t("Vencimento: "+data(parcelas[0].vencimento),x+82,y+18,w-82,10);t(moeda(d.totalCentavos),x+82,y+34,w-82,16,true);t("Código indisponível neste teste.",x+82,y+55,w-82,9,false,gray);y+=80;}
  else{t((parcelas.length===1?"Boleto à vista":"Boleto parcelado — "+parcelas.length+" parcelas")+" | "+provider,x,y,w,10,true);y+=18;
  const header=()=>{rect(x,y,w,19,navy);t("Parcela",x+9,y+4,100,9,true,"#FFFFFF");t("Vencimento",x+165,y+4,150,9,true,"#FFFFFF");t("Valor",x+330,y+4,175,9,true,"#FFFFFF","right");y+=19;};header();
  for(const p of parcelas){if(y+19>bottom){page();header();}rect(x,y,w,19,p.numero%2?pale:"#FFFFFF");t(String(p.numero).padStart(2,"0")+" / "+String(parcelas.length).padStart(2,"0"),x+9,y+4,100,9);t(data(p.vencimento),x+165,y+4,150,9);t(moeda(p.valorCentavos),x+330,y+4,175,9,true,navy,"right");y+=19;}ensure(28);t("Boletos e códigos bancários indisponíveis neste teste.",x,y+5,w,9,false,gray);y+=23;}
  section("04 / Consulta da nota fiscal oficial",75);
  placeholder(x,y,"QR FISCAL\nTESTE");t("Portal Nacional da NFS-e",x+82,y+2,w-82,11,true);t("www.nfse.gov.br",x+82,y+19,w-82,10);t("Chave e QR fiscal disponíveis após validação da nota oficial. Não utilizar para pagamento.",x+82,y+36,w-82,9,false,gray);
  const range=doc.bufferedPageRange();
  for(let i=range.start;i<range.start+range.count;i++){doc.switchToPage(i);rect(x,773,w,1,gold);t("Documento complementar. Não substitui a NFS-e oficial nem comprova pagamento.",x,782,w-35,8,false,gray);t(String(i+1)+"/"+range.count,x+w-35,782,35,8,true,gray,"right");t("Dados fictícios — exclusivamente para teste.",x,795,w,8,false,gray);}
  doc.end();return resultado;
}
module.exports={gerarDemonstrativoTeste};
