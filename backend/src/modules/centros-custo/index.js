// Cadastro oficial de centros de custo (mesmas colunas da tabela `centro_de_custo` do
// Supabase: centro_custo, setores, unidade). Dá o nome certo de cada CC e confere códigos.
const LISTA_PADRAO = require('./data/centros-custo.json');

function normalizarNome(texto) {
  return String(texto || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

const normalizarCodigo = (codigo) => String(codigo || '').trim().toUpperCase();
const PREFIXO_UNIDADE = /^\d{4}(?=[A-Z])/;
const semUnidade = (codigo) => normalizarCodigo(codigo).replace(/^\d+/, '');

function criarCadastroCentrosCusto(lista = LISTA_PADRAO) {
  const porCodigo = new Map();
  const porNome = new Map();
  const porSufixo = new Map();

  for (const linha of lista) {
    const codigo = normalizarCodigo(linha.centro_custo);
    if (!codigo) continue;
    const item = { codigo, nome: String(linha.setores || '').replace(/\s+/g, ' ').trim(), unidade: String(linha.unidade || '') };
    porCodigo.set(codigo, item);

    const nome = normalizarNome(item.nome);
    if (nome) porNome.set(nome, [...(porNome.get(nome) || []), item]);
    const sufixo = semUnidade(codigo);
    porSufixo.set(sufixo, [...(porSufixo.get(sufixo) || []), item]);
  }

  const prefixos = new Set([...porCodigo.keys()].map((c) => (PREFIXO_UNIDADE.exec(c) || [])[0]).filter(Boolean));
  const unidadePadrao = prefixos.size === 1 ? [...prefixos][0] : null;

  return {
    tamanho: porCodigo.size,
    unidadePadrao,
    ajustarUnidade(codigo) {
      const c = normalizarCodigo(codigo);
      return unidadePadrao ? c.replace(PREFIXO_UNIDADE, unidadePadrao) : c;
    },
    buscar: (codigo) => porCodigo.get(normalizarCodigo(codigo)) || null,
    buscarPorNome: (setor) => porNome.get(normalizarNome(setor)) || [],
    sugerirParaCodigo(codigo) {
      const alvo = normalizarCodigo(codigo);
      return (porSufixo.get(semUnidade(alvo)) || []).filter((i) => i.codigo !== alvo);
    },
  };
}

function montarCadastro(lista) {
  const cadastro = criarCadastroCentrosCusto(lista);
  const itens = lista
    .map((l) => ({ codigo: String(l.centro_custo || '').trim().toUpperCase(), nome: String(l.setores || '').replace(/\s+/g, ' ').trim() }))
    .filter((i) => i.codigo)
    .sort((a, b) => a.codigo.localeCompare(b.codigo));
  return { ...cadastro, lista: itens };
}

const cadastroDoCodigo = montarCadastro(LISTA_PADRAO);

function criarFonteDeCadastro(repo, unidade, { validadeMs = 10 * 60 * 1000 } = {}) {
  let cache = null;
  let expira = 0;
  return async function obterCadastro() {
    if (cache && Date.now() < expira) return cache;
    try {
      const lista = await repo.listarCentrosCusto(unidade);
      cache = lista && lista.length ? montarCadastro(lista) : cadastroDoCodigo;
    } catch (e) {
      console.error('[Centros de custo] Usando a lista do código; o banco falhou:', e.message);
      cache = cadastroDoCodigo;
    }
    expira = Date.now() + validadeMs;
    return cache;
  };
}

module.exports = { criarCadastroCentrosCusto, montarCadastro, cadastroDoCodigo, criarFonteDeCadastro, normalizarNome };
