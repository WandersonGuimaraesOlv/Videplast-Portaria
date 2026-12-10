const fs = require('fs');
const path = require('path');
const express = require('express');
const config = require('./config');
const supabase = require('./lib/supabase');
const { criarApp } = require('./app');
const {
  criarRepositorioPostgres,
  criarRepositorioSupabase,
  repositorioIndisponivel,
  criarRepositorioMemoria,
} = require('./modules/dados');
const { sementeLocalV2 } = require('./modules/dados/semente-local');

const caminhoDadosLocais = path.resolve(__dirname, '../../local/dados-locais.json');

const repo = config.databaseUrl
  ? criarRepositorioPostgres({ databaseUrl: config.databaseUrl, fotosDir: config.fotosDir })
  : supabase
    ? criarRepositorioSupabase(supabase, { bucket: config.bucketFotos })
    : config.modoLocal
      ? criarRepositorioMemoria(sementeLocalV2(), { caminhoArquivo: caminhoDadosLocais })
      : repositorioIndisponivel();

const app = criarApp({
  repo,
  filial: config.filial,
  usuarioDev: config.usuarioDev || (config.modoLocal ? 'gestor.ti' : ''),
  modoLocal: config.modoLocal,
  limiteUploadMb: config.limiteUploadMb,
  emailRelatorio: config.emailRelatorio,
});

// Em homologação local (MODO_LOCAL=sim), entrega também o frontend React compilado na mesma porta.
if (config.modoLocal) {
  const pastaDist = path.resolve(__dirname, '../../frontend/dist');
  const indexHtml = path.join(pastaDist, 'index.html');
  if (fs.existsSync(indexHtml)) {
    app.use('/portaria', express.static(pastaDist));
    app.use(express.static(pastaDist));
    app.get(/^\/(?!api(?:\/|$)).*/, (req, res) => res.sendFile(indexHtml));
  }
}

async function iniciar() {
  if (typeof repo.inicializar === 'function') {
    await repo.inicializar();
    console.log('[Banco] PostgreSQL local inicializado e tabelas por_* conferidas.');
  }
  app.listen(config.porta, () => {
    const modo = config.databaseUrl ? ' (PostgreSQL Local)' : config.modoLocal ? ' (MODO_LOCAL v2)' : '';
    console.log(`[Servidor] Controle de Portaria ativo na porta ${config.porta}${modo}`);
  });
}

iniciar().catch((e) => {
  console.error('[Fatal] Falha ao iniciar o Controle de Portaria:', e);
  process.exit(1);
});
