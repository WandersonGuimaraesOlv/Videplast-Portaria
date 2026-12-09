const { criarRepositorioPostgres } = require('./repositorio-postgres');
const { criarRepositorioSupabase, repositorioIndisponivel } = require('./repositorio-supabase');
const { criarRepositorioMemoria } = require('./repositorio-memoria');

module.exports = { criarRepositorioPostgres, criarRepositorioSupabase, repositorioIndisponivel, criarRepositorioMemoria };
