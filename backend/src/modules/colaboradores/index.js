// Cadastro de colaboradores da plataforma: quem já foi contratado mas ainda não está na base de crachás.
// Entra à mão (porteiro, vigilante ou TI) ou pelo relatório que o RH manda (.xlsx). A busca de crachá
// (/api/pessoas/cracha) procura primeiro na base oficial (crachas) e depois aqui.
const XLSX = require('xlsx');
const { erro, textoLimpo } = require('../shared');
const { exigirOperacaoOuGestor, exigirGestor, exigirLeitura } = require('../identidade');

const semAcento = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');

function criarColaboradores({ repo, obterCadastro, aoMudar = () => {}, agora = () => new Date().toISOString() }) {
  async function normalizar(corpo, origem) {
    const cracha = textoLimpo(corpo.cracha).replace(/\.0$/, '');
    if (!/^[0-9A-Za-z._-]{1,30}$/.test(cracha)) throw erro(400, `Crachá "${corpo.cracha ?? ''}" inválido.`);
    const nome = textoLimpo(corpo.nome).toUpperCase();
    if (!nome) throw erro(400, 'Informe o nome do colaborador.');
    const cadastro = await obterCadastro();
    const codigo = cadastro.ajustarUnidade(corpo.centro_custo);
    let cc = codigo ? cadastro.buscar(codigo) : null;
    if (codigo && !cc) throw erro(400, `Centro de custo "${corpo.centro_custo}" não existe no cadastro da filial.`);
    const setor = textoLimpo(corpo.setor) || (cc ? cc.nome : '');
    if (!cc && setor) {
      const porNome = cadastro.buscarPorNome(setor);
      if (porNome.length === 1) cc = porNome[0];
    }
    return { cracha, nome, setor, centro_custo: cc ? cc.codigo : '', origem, ativo: corpo.ativo !== false };
  }

  async function listar(usuario, { busca = '' } = {}) {
    exigirLeitura(usuario, 'pessoas');
    const lista = await repo.listarColaboradores();
    const termo = semAcento(busca);
    return termo ? lista.filter((c) => semAcento(`${c.cracha} ${c.nome} ${c.setor} ${c.centro_custo}`).includes(termo)) : lista;
  }

  async function salvar(usuario, corpo, crachaParam = null) {
    exigirOperacaoOuGestor(usuario);
    if (crachaParam !== null) exigirGestor(usuario);
    const dados = await normalizar({ ...corpo, cracha: crachaParam ?? corpo.cracha }, 'manual');
    const naBase = await repo.buscarCracha(dados.cracha).catch(() => null);
    if (crachaParam === null && naBase && naBase.origem === 'crachas') {
      throw erro(400, `O crachá ${dados.cracha} já está na base oficial (${naBase.nome}). Não precisa cadastrar.`);
    }
    const [salvo] = await repo.salvarColaboradores([{ ...dados, atualizado_em: agora(), atualizado_por: usuario.cracha }]);
    await repo.registrarHistorico({
      modulo: 'colaboradores', chave: dados.cracha, acao: crachaParam !== null ? 'alterou' : 'cadastrou',
      mudancas: [dados], quem_cracha: usuario.cracha, quem_nome: usuario.nome || '', quando: agora(),
    });
    aoMudar();
    return salvo;
  }

  async function excluir(usuario, crachaParam) {
    exigirGestor(usuario);
    const cracha = textoLimpo(crachaParam);
    const atual = await repo.buscarColaborador(cracha);
    if (!atual) throw erro(404, 'Colaborador não encontrado no cadastro da plataforma.');
    await repo.excluirColaborador(cracha);
    await repo.registrarHistorico({ modulo: 'colaboradores', chave: cracha, acao: 'excluiu', mudancas: [atual], quem_cracha: usuario.cracha, quem_nome: usuario.nome || '', quando: agora() });
    return { excluido: true };
  }

  /** Relatório do RH (.xlsx): acha as colunas pelo nome (crachá/matrícula, nome, setor, centro de custo). */
  async function importar(usuario, arquivo, { gravar = false } = {}) {
    exigirGestor(usuario);
    const wb = XLSX.read(arquivo.buffer, { type: 'buffer' });
    const avisos = [];
    const linhas = [];
    let lidos = 0;
    for (const nomeAba of wb.SheetNames) {
      const matriz = XLSX.utils.sheet_to_json(wb.Sheets[nomeAba], { header: 1, defval: '', raw: false });
      let cab = -1;
      let col = {};
      for (let i = 0; i < Math.min(15, matriz.length); i++) {
        const nomes = matriz[i].map(semAcento);
        const achar = (...padroes) => nomes.findIndex((n) => padroes.some((p) => n.includes(p)));
        const c = { cracha: achar('CRACHA', 'MATRICULA', 'REGISTRO', 'CHAPA'), nome: achar('NOME', 'COLABORADOR', 'FUNCIONARIO'), setor: achar('SETOR', 'DEPARTAMENTO', 'SECAO'), cc: achar('CENTRODECUSTO', 'CENTROCUSTO', 'CCUSTO') };
        if (c.cracha >= 0 && c.nome >= 0) { cab = i; col = c; break; }
      }
      if (cab < 0) continue;
      for (let r = cab + 1; r < matriz.length; r++) {
        const l = matriz[r];
        const cracha = textoLimpo(l[col.cracha]);
        const nome = textoLimpo(l[col.nome]);
        if (!cracha && !nome) continue;
        lidos += 1;
        try {
          linhas.push(await normalizar({ cracha, nome, setor: col.setor >= 0 ? l[col.setor] : '', centro_custo: col.cc >= 0 ? l[col.cc] : '' }, 'rh'));
        } catch (e) {
          avisos.push(`${nomeAba} linha ${r + 1}: ${e.message}`);
        }
      }
    }
    if (!lidos) throw erro(400, 'Não achei as colunas de crachá/matrícula e nome no relatório.');
    const existentes = new Map((await repo.listarColaboradores()).map((c) => [c.cracha, c]));
    let novos = 0;
    let atualizados = 0;
    let naBaseOficial = 0;
    const gravar_ = [];
    for (const l of linhas) {
      const oficial = await repo.buscarCracha(l.cracha).catch(() => null);
      if (oficial && oficial.origem === 'crachas') { naBaseOficial += 1; continue; }
      if (existentes.has(l.cracha)) atualizados += 1; else novos += 1;
      gravar_.push({ ...l, atualizado_em: agora(), atualizado_por: usuario.cracha });
    }
    if (gravar && gravar_.length) {
      await repo.salvarColaboradores(gravar_);
      await repo.registrarHistorico({ modulo: 'colaboradores', chave: arquivo.originalname || 'relatorio-rh.xlsx', acao: 'importou_rh', mudancas: [{ novos, atualizados }], quem_cracha: usuario.cracha, quem_nome: usuario.nome || '', quando: agora() });
      aoMudar();
    }
    return { gravado: Boolean(gravar), lidos, novos, atualizados, ja_na_base_oficial: naBaseOficial, ignorados: avisos.length, avisos: avisos.slice(0, 50) };
  }

  return { listar, salvar, excluir, importar };
}

module.exports = { criarColaboradores };
