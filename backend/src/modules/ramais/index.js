// Lista de ramais da empresa (aba "Ramal" da planilha CONTROLE DIÁRIO), para a guarita achar rápido quem chamar.
// Operador de guarita e gestor mantêm a lista; só o gestor exclui. Todo mundo com acesso à plataforma consulta.
const { erro, textoLimpo } = require('../shared');
const { exigirOperacaoOuGestor, exigirGestor } = require('../identidade');

function criarRamais({ repo, agora = () => new Date().toISOString() }) {
  function validar(corpo) {
    const ramal = textoLimpo(corpo.ramal).slice(0, 30);
    const nome = textoLimpo(corpo.nome).slice(0, 120);
    const setor = textoLimpo(corpo.setor).slice(0, 120);
    if (!ramal) throw erro(400, 'Informe o número do ramal.');
    if (!nome && !setor) throw erro(400, 'Informe o nome ou o setor do ramal.');
    return { ramal, nome, setor, observacao: textoLimpo(corpo.observacao).slice(0, 300), ativo: corpo.ativo !== false };
  }

  async function listar(usuario) {
    const lista = await repo.listarRamais();
    return usuario.gestor ? lista : lista.filter((r) => r.ativo !== false);
  }

  async function salvar(usuario, corpo, idParam = null) {
    exigirOperacaoOuGestor(usuario);
    const campos = validar(corpo || {});
    const carimbo = { atualizado_em: agora(), atualizado_por: usuario.cracha };
    if (idParam !== null && idParam !== undefined) {
      const atual = await repo.buscarRamal(Number(idParam));
      if (!atual) throw erro(404, 'Ramal não encontrado.');
      const salvo = await repo.atualizarRamal(atual.id, { ...campos, ...carimbo });
      await repo.registrarHistorico({
        modulo: 'ramais', chave: String(atual.id), acao: 'alterou',
        mudancas: [{ antes: { ramal: atual.ramal, nome: atual.nome, setor: atual.setor }, depois: campos }],
        quem_cracha: usuario.cracha, quem_nome: usuario.nome || '', quando: agora(),
      });
      return salvo;
    }
    const salvo = await repo.inserirRamal({ ...campos, ...carimbo, criado_em: agora() });
    await repo.registrarHistorico({
      modulo: 'ramais', chave: String(salvo.id), acao: 'criou', mudancas: [campos],
      quem_cracha: usuario.cracha, quem_nome: usuario.nome || '', quando: agora(),
    });
    return salvo;
  }

  async function excluir(usuario, idParam) {
    exigirGestor(usuario);
    const atual = await repo.buscarRamal(Number(idParam));
    if (!atual) throw erro(404, 'Ramal não encontrado.');
    await repo.excluirRamal(atual.id);
    await repo.registrarHistorico({
      modulo: 'ramais', chave: String(atual.id), acao: 'excluiu', mudancas: [{ ramal: atual.ramal, nome: atual.nome, setor: atual.setor }],
      quem_cracha: usuario.cracha, quem_nome: usuario.nome || '', quando: agora(),
    });
    return { excluido: true };
  }

  return { listar, salvar, excluir };
}

module.exports = { criarRamais };
