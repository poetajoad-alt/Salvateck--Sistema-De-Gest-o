"use strict";
const { Pool } = require("pg");

function criarPool() {
  return new Pool({
    max: 5,
    connectionTimeoutMillis: 3000,
    idleTimeoutMillis: 10000,
    statement_timeout: 10000,
    application_name: "salvateck-integracoes",
  });
}

module.exports = { criarPool };
