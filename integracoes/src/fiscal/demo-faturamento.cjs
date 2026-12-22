"use strict";
const fs=require("node:fs");
const path=require("node:path");
const {gerarDemonstrativoTeste}=require("./faturamento-pdf.cjs");
const {sugerirParcelamento}=require("../../dominio/cobrancas.cjs");
(async()=>{const dir=path.resolve(process.argv[2]||"pdf-teste");fs.mkdirSync(dir,{recursive:true});const logo=path.join(__dirname,"recibo-logo.png");for(const [metodo,n] of [["pix",1],["boleto",1],["boleto",3],["boleto",6]]){const pdf=await gerarDemonstrativoTeste({numero:"00012345",emissao:"2026-12-19",competencia:"12/2026",prestador:"SALVATECK GROUP LTDA. — exemplo",tomador:"Condomínio Exemplo — dados fictícios",descricao:"Manutenção preventiva em instalações prediais.",brutoCentavos:150000,totalCentavos:150000,metodo,provedor:"asaas",parcelas:sugerirParcelamento(150000,n,"2027-01-10")},logo);fs.writeFileSync(path.join(dir,metodo+"-"+n+".pdf"),pdf);}console.log(dir);})().catch(e=>{console.error(e.message);process.exitCode=1;});
