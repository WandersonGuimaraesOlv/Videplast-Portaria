// Serviço de Equipe e Permissões: operadores de guarita (vigilantes), supervisores de CC, gestores TI e busca de crachás.
const { erro, textoLimpo } = require('../shared');
const { exigirGestor, exigirOperacaoOuGestor, exigirAlgumPapel } = require('../identidade');

function criarEquipe({ repo, obterCadastro, aoMudar = () => {}, agora = () => new Date().toISOString() }) {
  async function buscarPessoa(usuario, crachaParam) {
    // Permite chamada antiga buscarPessoa(cracha) em testes unitários diretos
    const cracha = textoLimpo(crachaParam !== undefined ? crachaParam : usuario);
    if (crachaParam !== undefined && usuario) exigirAlgumPapel(usuario);
    if (!cracha) throw erro(400, 'Informe o crachá.');
    const pessoa = await repo.buscarCracha(cracha).catch(() => null);
    if (!pessoa) return null;

    const cadastro = await obterCadastro();
    const ccExplicito = pessoa.centro_custo ? cadastro.buscar(cadastro.ajustarUnidade(pessoa.centro_custo)) : null;
    const ccsSugeridos = !ccExplicito && pessoa.setor ? cadastro.buscarPorNome(pessoa.setor) : [];
    const ccSugerido = ccExplicito ? ccExplicito.codigo : ccsSugeridos.length === 1 ? ccsSugeridos[0].codigo : '';
    return {
      ...pessoa,
      setor: pessoa.setor || (ccExplicito ? ccExplicito.nome : ''),
      centro_custo_sugerido: ccSugerido,
    };
  }

  /** Lista enxuta de porteiros e vigilantes ativos para o modal de Abrir Turno na guarita. */
  async function listarOperadoresAtivos(usuario) {
    exigirOperacaoOuGestor(usuario);
    const lista = await repo.listarOperadores();
    return lista
      .filter((o) => o.ativo !== false)
      .map((o) => ({
        cracha: o.cracha,
        nome: o.nome,
        funcao: o.funcao || 'vigilante',
        posto_padrao: o.posto_padrao || 'Portaria Principal',
        turno_padrao: o.turno_padrao || '1º Turno',
      }));
  }

  async function listarTudo(usuario) {
    exigirGestor(usuario);
    const [operadores, supervisores, gestores, perfis, cadastro] = await Promise.all([
      repo.listarOperadores(),
      repo.listarSupervisores(),
      repo.listarGestores(),
      repo.listarPerfis(),
      obterCadastro(),
    ]);
    return { operadores, supervisores, gestores, perfis, centrosCusto: cadastro.lista };
  }

  async function listarCentrosCusto() {
    const cadastro = await obterCadastro();
    return cadastro.lista;
  }

  async function salvarOperador(usuario, corpo) {
    exigirGestor(usuario);
    const cracha = textoLimpo(corpo.cracha);
    if (!cracha) throw erro(400, 'Informe o crachá ou login do operador de guarita.');
    const pessoa = await repo.buscarCracha(cracha).catch(() => null);
    const nome = textoLimpo(corpo.nome) || (pessoa ? pessoa.nome : '');
    if (!nome) throw erro(400, 'Informe o nome do operador de guarita.');

    const salvo = await repo.salvarOperador({
      cracha,
      nome,
      posto_padrao: textoLimpo(corpo.posto_padrao) || 'Portaria Principal',
      turno_padrao: textoLimpo(corpo.turno_padrao) || '1º Turno',
      funcao: corpo.funcao === 'porteiro' ? 'porteiro' : 'vigilante',
      ativo: corpo.ativo !== false,
    });
    aoMudar();
    await repo.registrarHistorico({
      modulo: 'equipe',
      chave: cracha,
      acao: 'salvou_operador',
      quem_cracha: usuario.cracha,
      quem_nome: usuario.nome,
      quando: agora(),
    });
    return salvo;
  }

  async function removerOperador(usuario, crachaParam) {
    exigirGestor(usuario);
    const cracha = textoLimpo(crachaParam);
    await repo.removerOperador(cracha);
    aoMudar();
  }

  async function adicionarSupervisor(usuario, corpo) {
    exigirGestor(usuario);
    const cracha = textoLimpo(corpo.cracha);
    if (!cracha) throw erro(400, 'Informe o crachá ou login do supervisor.');

    const cadastro = await obterCadastro();
    const codigo = cadastro.ajustarUnidade(corpo.centro_custo);
    const cc = cadastro.buscar(codigo);
    if (!cc) throw erro(400, `Centro de custo "${corpo.centro_custo}" não encontrado.`);

    const pessoa = await repo.buscarCracha(cracha).catch(() => null);
    const nome = textoLimpo(corpo.nome) || (pessoa ? pessoa.nome : '');

    await repo.adicionarSupervisores([{ cracha, nome, centro_custo: cc.codigo, criado_em: agora() }]);
    aoMudar();
    return { cracha, nome, centro_custo: cc.codigo };
  }

  async function removerSupervisor(usuario, crachaParam, ccParam) {
    exigirGestor(usuario);
    await repo.removerSupervisor(textoLimpo(crachaParam), textoLimpo(ccParam).toUpperCase());
    aoMudar();
  }

  async function adicionarGestor(usuario, corpo) {
    exigirGestor(usuario);
    const cracha = textoLimpo(corpo.cracha);
    if (!cracha) throw erro(400, 'Informe o crachá ou login do gestor.');
    const pessoa = await repo.buscarCracha(cracha).catch(() => null);
    const nome = textoLimpo(corpo.nome) || (pessoa ? pessoa.nome : '');
    const salvo = await repo.adicionarGestor({ cracha, nome, criado_em: agora() });
    aoMudar();
    return salvo;
  }

  async function removerGestor(usuario, crachaParam) {
    exigirGestor(usuario);
    const cracha = textoLimpo(crachaParam);
    if (cracha === usuario.cracha) {
      throw erro(400, 'Você não pode remover o seu próprio acesso de gestor.');
    }
    const todos = await repo.listarGestores();
    if (todos.length <= 1) {
      throw erro(400, 'A plataforma precisa manter pelo menos um gestor cadastrado.');
    }
    await repo.removerGestor(cracha);
    aoMudar();
  }

  const PAPEIS = { gerente: 'Gerente (vê tudo)', expedicao: 'Expedição (só frota)', almoxarifado: 'Almoxarifado (só retiradas fora de hora)' };

  async function adicionarPerfil(usuario, corpo) {
    exigirGestor(usuario);
    const cracha = textoLimpo(corpo.cracha);
    if (!cracha) throw erro(400, 'Informe o crachá ou login.');
    if (!PAPEIS[corpo.papel]) throw erro(400, 'Escolha o perfil: gerente, expedição ou almoxarifado.');
    const pessoa = await repo.buscarCracha(cracha).catch(() => null);
    const nome = textoLimpo(corpo.nome) || (pessoa ? pessoa.nome : '');
    const salvo = await repo.adicionarPerfil({ cracha, nome, papel: corpo.papel, criado_em: agora() });
    aoMudar();
    await repo.registrarHistorico({ modulo: 'equipe', chave: cracha, acao: `adicionou_perfil_${corpo.papel}`, quem_cracha: usuario.cracha, quem_nome: usuario.nome, quando: agora() });
    return salvo;
  }

  async function removerPerfil(usuario, crachaParam, papel) {
    exigirGestor(usuario);
    await repo.removerPerfil(textoLimpo(crachaParam), textoLimpo(papel));
    aoMudar();
    await repo.registrarHistorico({ modulo: 'equipe', chave: textoLimpo(crachaParam), acao: `removeu_perfil_${textoLimpo(papel)}`, quem_cracha: usuario.cracha, quem_nome: usuario.nome, quando: agora() });
  }

  return {
    adicionarPerfil,
    removerPerfil,
    buscarPessoa,
    listarOperadoresAtivos,
    listarTudo,
    listarCentrosCusto,
    salvarOperador,
    removerOperador,
    adicionarSupervisor,
    removerSupervisor,
    adicionarGestor,
    removerGestor,
  };
}

module.exports = { criarEquipe };
