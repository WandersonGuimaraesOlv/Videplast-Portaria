// Única leitura de variáveis de ambiente do backend.
const path = require('path');
require('dotenv').config();

const producao = process.env.NODE_ENV === 'production';

module.exports = {
  porta: Number(process.env.PORT) || 5000,
  producao,
  // Banco PostgreSQL local no Docker (ex.: postgresql://portaria:...@db:5432/portaria) — padrão de produção da Portaria
  databaseUrl: process.env.DATABASE_URL || '',
  fotosDir: process.env.FOTOS_DIR || path.resolve(__dirname, '../../local/fotos'),
  // Opcional (legado): Supabase, usado somente se DATABASE_URL não estiver definido
  supabaseUrl: process.env.SUPABASE_URL || '',
  supabaseKey: process.env.SUPABASE_KEY || '',
  bucketFotos: process.env.BUCKET_FOTOS || 'portaria-fotos',
  // Filial da unidade (Rio Verde = 1005) e da lista oficial de centros de custo
  filial: Number(process.env.FILIAL) || 1005,
  limiteUploadMb: Number(process.env.LIMITE_UPLOAD_MB) || 20,
  emailRelatorio: process.env.EMAIL_RELATORIO || '',
  // Só fora de produção (npm run dev): crachá usado quando o Nginx não manda o X-Usuario
  usuarioDev: producao ? '' : process.env.USUARIO_DEV || '',
  // Só fora de produção: permite testar localmente gravando em arquivo JSON sem Postgres/Supabase
  modoLocal: !producao && process.env.MODO_LOCAL === 'sim',
};
