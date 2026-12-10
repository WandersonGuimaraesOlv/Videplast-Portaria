// Quem está usando a tela. O Nginx do servidor só deixa entrar quem o Portal de Acesso liberou
// e repassa o crachá/login no cabeçalho X-Usuario (sobrescrevendo o que vier do navegador).
// Papéis (docs/ESPECIFICACAO-V2.md):
//   gestor (por_gestores)          tudo, inclusive cadastros
//   operador (por_operadores)      porteiro ou vigilante: registra na guarita
//   leitura_total                  gerente (por_perfis) ou supervisor (por_supervisores): vê tudo, não registra
//   expedicao (por_perfis)         só a Frota, em consulta
//   almoxarifado (por_perfis)      só as retiradas fora de hora: consulta, exporta e confirma a baixa SAP
const { erro } = require('../shared/erros');

function lerCookieDev(cabecalhoCookie) {
  if (!cabecalhoCookie) return '';
  for (const parte of String(cabecalhoCookie).split(';')) {
    const [k, ...v] = parte.trim().split('=');
    if (k === 'portaria_dev_usuario') return decodeURIComponent(v.join('=')).trim();
  }
  return '';
}

function criarIdentificacao(repo, { usuarioDev = '', modoLocal = false, validadeMs = 60 * 1000 } = {}) {
  const cache = new Map();

  async function carregar(cracha) {
    const guardado = cache.get(cracha);
    if (guardado && guardado.expira > Date.now()) return guardado.usuario;

    const [gestorReg, operadorReg, ccs, perfis, pessoa] = await Promise.all([
      repo.buscarGestor(cracha),
      repo.buscarOperador(cracha),
      repo.ccsDoSupervisor(cracha),
      repo.perfisDoCracha(cracha),
      repo.buscarCracha(cracha).catch(() => null),
    ]);

    const gestor = Boolean(gestorReg);
    const operador = Boolean(operadorReg && operadorReg.ativo !== false);
    const listaCcs = [...new Set(ccs || [])].sort();
    const nome = (pessoa && pessoa.nome) || (operadorReg && operadorReg.nome) || (gestorReg && gestorReg.nome) || '';

    const posto = (operadorReg && operadorReg.posto_padrao) || 'Portaria Principal';
    const turnoAberto = typeof repo.buscarTurnoAberto === 'function' ? await repo.buscarTurnoAberto(posto).catch(() => null) : null;

    const usuario = {
      cracha,
      nome,
      gestor,
      operador,
      funcao: operador ? operadorReg.funcao || 'vigilante' : '',
      leitura_total: (perfis || []).includes('gerente') || listaCcs.length > 0,
      expedicao: (perfis || []).includes('expedicao'),
      almoxarifado: (perfis || []).includes('almoxarifado'),
      posto,
      turno: (operadorReg && operadorReg.turno_padrao) || '1º Turno',
      ccs: listaCcs,
      turnoAtual: turnoAberto
        ? {
            id: turnoAberto.id,
            posto: turnoAberto.posto,
            turno: turnoAberto.turno,
            porteiro_cracha: turnoAberto.porteiro_cracha,
            porteiro_nome: turnoAberto.porteiro_nome,
            vigilante_cracha: turnoAberto.vigilante_cracha,
            vigilante_nome: turnoAberto.vigilante_nome,
            substituto_cracha: turnoAberto.substituto_cracha,
            substituto_nome: turnoAberto.substituto_nome,
            aberto_em: turnoAberto.aberto_em,
            status: turnoAberto.status,
          }
        : null,
    };
    cache.set(cracha, { usuario, expira: Date.now() + validadeMs });
    return usuario;
  }

  async function identificar(req, res, next) {
    const cookieLocal = modoLocal ? lerCookieDev(req.headers && req.headers.cookie) : '';
    const cracha = String(req.get('x-usuario') || cookieLocal || usuarioDev || '').trim();
    if (!/^[0-9A-Za-z@._-]{1,80}$/.test(cracha)) {
      next(erro(401, 'Não consegui identificar quem está usando. Entre pelo Portal de Acesso e abra a plataforma de novo.'));
      return;
    }
    try {
      req.usuario = await carregar(cracha);
      next();
    } catch (e) {
      next(e);
    }
  }

  const esquecer = () => cache.clear();

  return { identificar, esquecer };
}

/** Quem registra na guarita: operador (porteiro/vigilante) ou gestor. */
function exigirOperacaoOuGestor(usuario) {
  if (!usuario || (!usuario.gestor && !usuario.operador)) {
    throw erro(403, 'Apenas o porteiro, o vigilante ou a TI podem registrar ou dar baixa nesta rotina.');
  }
}

/** Perfil Gestor (TI / Gestão Patrimonial). */
function exigirGestor(usuario) {
  if (!usuario || !usuario.gestor) {
    throw erro(403, 'Apenas gestores podem executar esta operação.');
  }
}

/** Quem vê tudo: gestor, operador ou leitura total (gerente/supervisor). */
const veTudo = (u) => Boolean(u && (u.gestor || u.operador || u.leitura_total));

/** Consulta de um módulo: expedição só vê frota; almoxarifado só vê almoxarifado. */
function exigirLeitura(usuario, modulo) {
  if (veTudo(usuario)) return;
  if (modulo === 'frota' && usuario && usuario.expedicao) return;
  if (modulo === 'almoxarifado' && usuario && usuario.almoxarifado) return;
  throw erro(403, 'Seu perfil não tem acesso a esta parte da Portaria. Peça à TI.');
}

/** Tem algum papel na plataforma (para consultas simples, como o nome de um crachá). */
function exigirAlgumPapel(usuario) {
  if (veTudo(usuario) || (usuario && (usuario.expedicao || usuario.almoxarifado))) return;
  throw erro(403, 'Seu acesso ainda não está vinculado à Portaria. Peça à TI.');
}

module.exports = { criarIdentificacao, exigirOperacaoOuGestor, exigirGestor, exigirLeitura, exigirAlgumPapel, veTudo };
