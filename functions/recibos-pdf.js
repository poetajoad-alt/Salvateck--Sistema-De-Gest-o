/* eslint-disable max-len */

"use strict";

// PDF A4 com fontes padrão WinAnsi e o logo PNG RGB do próprio repositório.
// Sem dependência nova nem acesso externo. Os dados vêm do registro imutável.
const fs = require("node:fs");
const path = require("node:path");
const {METODOS} = require("./recibos-dados");
const {assinaturaPdf, RESPONSAVEL_ASSINATURA} = require("./recibos-assinatura");
const navy = "0.055 0.220 0.380";
const gold = "0.79 0.60 0.19";
const gray = "0.30 0.33 0.36";
function hex(s) {
  return Buffer.from(String(s).normalize("NFC"), "latin1").toString("hex");
}
function dividir(s, max) {
  const words = String(s).split(/\s+/);
  const lines = []; let line = "";
  for (let word of words) {
    if (line && line.length + word.length + 1 > max) {
      lines.push(line); line = "";
    }
    while (word.length > max) {
      lines.push(word.slice(0, max)); word = word.slice(max);
    }
    if (word) line = line ? line + " " + word : word;
  }
  if (line) lines.push(line);
  return lines;
}
function logoPng() {
  const png = fs.readFileSync(path.join(__dirname, "recibo-logo.png"));
  if (png.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a" ||
      png[24] !== 8 || png[25] !== 2 || png[28] !== 0) {
    throw new Error("O logo precisa ser PNG RGB 8 bits sem entrelaçamento.");
  }
  const w = png.readUInt32BE(16); const h = png.readUInt32BE(20); const chunks = [];
  let at = 8;
  while (at + 12 <= png.length) {
    const len = png.readUInt32BE(at); const type = png.toString("ascii", at + 4, at + 8);
    if (at + 12 + len > png.length) throw new Error("Logo PNG inválido.");
    if (type === "IDAT") chunks.push(png.subarray(at + 8, at + 8 + len));
    if (type === "IEND") break;
    at += 12 + len;
  }
  if (!chunks.length) throw new Error("Logo sem dados.");
  return {w, h, bytes: Buffer.concat(chunks)};
}
function dataBr(d) {
  return String(d).split("-").reverse().join("/");
}
function dinheiro(n) {
  return "R$ " + (n / 100).toLocaleString("pt-BR", {minimumFractionDigits: 2, maximumFractionDigits: 2});
}
function criarPdf(r) {
  const logo = logoPng();
  const a = [];
  const t = (x, y, s, size=11, bold=false, color=navy) => {
    a.push(color+" rg BT /"+(bold?"F2":"F1")+" "+size+" Tf 1 0 0 1 "+x+" "+y+" Tm <"+hex(s)+"> Tj ET");
  };
  const line = (x1, y1, x2, y2, color=gold) => a.push(color+" RG 0.8 w "+x1+" "+y1+" m "+x2+" "+y2+" l S");
  const box = (x, y, w, h, fill, stroke=navy) => a.push(fill+" rg "+stroke+" RG 0.8 w "+x+" "+y+" "+w+" "+h+" re B");
  // Coordenadas PDF medidas de baixo para cima.
  line(40, 806, 555, 806);
  a.push("q 100 0 0 100 248 699 cm /Logo Do Q");
  t(168, 683, "RECIBO DE PAGAMENTO", 20, true);
  t(132, 663, "SALVATECK GROUP LTDA. | CNPJ: 55.837.619/0001-47", 10, true);
  box(40, 615, 515, 32, "0.95 0.96 0.97");
  t(52, 627, "Nº DO RECIBO: "+String(r.numero).padStart(3, "0"), 12, true);
  t(335, 627, "DATA: "+dataBr(r.dataEmissao), 11, true);
  t(40, 589, "RECEBEMOS DE:", 10, true, gray);
  let y=572;
  for (const s of dividir(r.pagador.nome, 42)) {
    t(40, y, s, 12, true); y-=15;
  }
  t(40, y-3, (r.pagador.documento.length===14?"CPF: ":"CNPJ: ")+r.pagador.documento, 11);
  y-=45;
  box(40, y-10, 515, 47, "1 1 1", gold);
  t(52, y+10, "VALOR RECEBIDO", 12, true);
  t(310, y+7, dinheiro(r.valorCentavos), 20, true);
  y-=34;
  t(40, y, "VALOR POR EXTENSO:", 10, true, gray); y-=15;
  for (const s of dividir(r.valorPorExtenso, 49)) {
    t(40, y, s, 10); y-=13;
  }
  y-=12;
  t(40, y, "REFERENTE A:", 10, true, gray); y-=15;
  for (const s of dividir(r.referenteA, 49)) {
    t(40, y, s, 10); y-=13;
  }
  y-=9;
  t(40, y, "FORMA DE PAGAMENTO:", 10, true, gray); y-=15;
  for (const s of dividir(r.formaPagamento==="outro"?r.detalhePagamento:METODOS[r.formaPagamento], 45)) {
    t(40, y, s, 11, true); y-=14;
  }
  y-=4;
  t(40, y, "DATA DO PAGAMENTO: "+dataBr(r.dataPagamento), 11);
  y-=26;
  t(40, y, "Para maior clareza, firmamos o presente recibo.", 10, false, gray);
  const assY=Math.min(y-52, 140);
  if (assY<73) throw new Error("Conteúdo excede o espaço do recibo.");
  line(40, assY, 281, assY, gray); line(314, assY, 555, assY, gray);
  t(78, assY-14, "SALVATECK GROUP LTDA.", 10, true);
  // Versão 1: preservar recibos antigos e reservas anteriores à autorização.
  // Versão 2: assinatura autorizada, desenhada no servidor acima da linha.
  if (r.versaoModelo === 2) {
    a.push(assinaturaPdf(341, assY+4, 187, 43));
    t(350, assY-14, RESPONSAVEL_ASSINATURA.nome, 9, true);
    t(380, assY-25, RESPONSAVEL_ASSINATURA.cargo, 8, false, gray);
  } else {
    t(337, assY-14, "ASSINATURA DO RESPONSÁVEL", 9, true);
  }
  t(40, 47, "Maringá - PR", 9, false, gray);
  line(40, 38, 555, 38);
  t(40, 25, "SALVATECK GROUP LTDA. | INNOVATION · ENGINEERING · EXCELLENCE · WORLDWIDE", 8, false, gray);
  const stream=Buffer.from(a.join("\n"), "ascii");
  const obj = [
    Buffer.from("<< /Type /Catalog /Pages 2 0 R >>"),
    Buffer.from("<< /Type /Pages /Kids [3 0 R] /Count 1 >>"),
    Buffer.from("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> /XObject << /Logo 6 0 R >> >> /Contents 7 0 R >>"),
    Buffer.from("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"),
    Buffer.from("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"),
    Buffer.concat([Buffer.from("<< /Type /XObject /Subtype /Image /Width "+logo.w+" /Height "+logo.h+" /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors 3 /BitsPerComponent 8 /Columns "+logo.w+" >> /Length "+logo.bytes.length+" >>\nstream\n"), logo.bytes, Buffer.from("\nendstream")]),
    Buffer.concat([Buffer.from("<< /Length "+stream.length+" >>\nstream\n"), stream, Buffer.from("\nendstream")]),
  ];
  const chunks=[Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")]; const offsets=[0];
  let pos=chunks[0].length;
  for (let i=0; i<obj.length; i++) {
    offsets.push(pos);
    const block=Buffer.concat([Buffer.from((i+1)+" 0 obj\n"), obj[i], Buffer.from("\nendobj\n")]);
    chunks.push(block); pos+=block.length;
  }
  const xref="xref\n0 "+offsets.length+"\n0000000000 65535 f \n"+
    offsets.slice(1).map((n)=>String(n).padStart(10, "0")+" 00000 n \n").join("")+
    "trailer\n<< /Size "+offsets.length+" /Root 1 0 R >>\nstartxref\n"+pos+"\n%%EOF\n";
  chunks.push(Buffer.from(xref));
  return Buffer.concat(chunks);
}
module.exports={criarPdf};
