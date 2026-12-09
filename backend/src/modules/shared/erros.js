/** Cria erro HTTP padronizado com código de status e mensagem amigável em português. */
function erro(status, mensagem) {
  const e = new Error(mensagem);
  e.status = status;
  return e;
}

/** Extrai a primeira mensagem clara de erro do Zod. */
function getZodErrorMessage(zodError) {
  const issue = zodError && zodError.issues && zodError.issues[0];
  if (!issue) return 'Dados inválidos.';
  return issue.message || 'Dados inválidos.';
}

module.exports = { erro, getZodErrorMessage };
