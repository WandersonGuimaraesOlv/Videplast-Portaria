# Controle de Portaria v2 — especificação (contrato entre banco, API e telas)

Pedido do dono (01/12/2026), além das planilhas:
1. Cada turno tem um **porteiro** e um **vigilante** usando a ferramenta. Todo registro guarda **quem dos dois registrou**.
2. No fim do turno: **relatório do turno** (tudo que aconteceu). Indicadores por turno na **semana** e no **mês** (qual turno dá mais trabalho).
3. **Expedição**: só vê os dados dos veículos (KM, viagens).
4. **Supervisor ou gerente**: vê tudo (só consulta).
5. Rateios: relatórios **mensais** para calcular rateios e valores (táxi por CC, KM por placa).
6. **Cadastro de colaborador** na plataforma (além da base de crachás/RH): quem foi contratado e ainda não está na base.
7. **Almoxarifado**: um usuário que consulta as retiradas fora de hora e **exporta só isso**.
8. Saída do motorista: informa as **NFs**. Na chegada: **confere** quantidade e numeração dos canhotos com as NFs que saíram.
9. Tela de **NFs pendentes de canhoto**, para dar baixa depois.

Horários: o servidor roda em UTC; o container usa `TZ=America/Sao_Paulo`. A API grava ISO UTC; telas mostram em Brasília.

## Perfis

`GET /api/eu` devolve `usuario`:
```
{ cracha, nome,
  gestor: bool,            // por_gestores: tudo + cadastros
  operador: bool,          // por_operadores ativo: registra na guarita
  funcao: 'porteiro'|'vigilante'|'',   // por_operadores.funcao
  leitura_total: bool,     // gerente (por_perfis) ou supervisor (por_supervisores): vê tudo, não registra
  expedicao: bool,         // por_perfis papel 'expedicao': só Frota (consulta)
  almoxarifado: bool,      // por_perfis papel 'almoxarifado': só Almoxarifado (consulta, exportar, baixa SAP)
  ccs: [..],               // CCs do supervisor (informativo)
  posto, turno,            // padrão do operador
  turnoAtual: null | { id, posto, turno, porteiro_cracha, porteiro_nome, vigilante_cracha, vigilante_nome, aberto_em } }
```
Abas visíveis:
| Aba | gestor | operador | leitura_total | expedicao | almoxarifado |
|---|---|---|---|---|---|
| Painel da Guarita / Turno | ✓ | ✓ | ✓ (consulta) | | |
| Frota Interna | ✓ | ✓ | ✓ | ✓ (consulta) | |
| Pátio & Canhotos NF | ✓ | ✓ | ✓ | | |
| Colaboradores & Táxi | ✓ | ✓ | ✓ | | |
| Almoxarifado | ✓ | ✓ | ✓ | | ✓ |
| Ocorrências | ✓ | ✓ | ✓ | | |
| Ramais | todos | | | | |
| Turnos (relatório e indicadores) | ✓ | ✓ | ✓ | | |
| Relatórios & Planilhas | ✓ | | ✓ | | |
| Cadastros & Equipe | ✓ | | | | |

Botões de registrar/baixar só para `gestor || operador` (exceto baixa SAP: gestor, almoxarifado, leitura_total? não — **gestor ou almoxarifado**).

## Turno (obrigatório para o operador registrar)

- `GET /api/turnos/atual?posto=` → `{ turno: null | {...} }` (o aberto do posto; padrão = posto do usuário)
- `POST /api/turnos` `{ posto, turno: '1º Turno'|'2º Turno'|'3º Turno', porteiro_cracha, vigilante_cracha, observacao }` → abre. Um aberto por posto. Porteiro e vigilante vêm de `por_operadores` (funcao). Operador ou gestor.
- `POST /api/turnos/:id/fechar` `{ observacao }` → fecha e devolve `{ turno, relatorio }`.
- `GET /api/turnos?de=YYYY-MM-DD&ate=YYYY-MM-DD` → lista de turnos com contagens.
- `GET /api/turnos/:id/relatorio` → `{ turno, totais: {viagens_saida, viagens_chegada, patio_entradas, patio_saidas, pessoas, canhotos_baixados, almoxarifado, ocorrencias}, por_quem: {porteiro: n, vigilante: n}, itens: { viagens:[], patio:[], pessoas:[], canhotos:[], almoxarifado:[], ocorrencias:[] } }`
- `GET /api/turnos/indicadores?periodo=semana|mes&ref=YYYY-MM-DD` → `{ periodo, de, ate, porTurno: [{ turno:'1º Turno', turnos_abertos, total, viagens, patio, pessoas, canhotos, almoxarifado, ocorrencias, ocorrencias_graves }], porDia: [{ dia, '1º Turno': n, ... }], destaque: '2º Turno' }`

Todo POST de registro (frota saída/chegada, pátio entrada/saída, canhoto, baixa de canhoto, colaboradores, baixa de colaborador, almoxarifado, ocorrência e complemento) aceita **`registrado_por: 'porteiro'|'vigilante'`**. A API grava em cada linha: `turno_id`, `registrado_por_cracha`, `registrado_por_nome`, `registrado_por_funcao` (do turno aberto do posto). Operador sem turno aberto recebe 400 "Abra o turno...". Gestor pode registrar sem turno (fica sem turno_id, registrado_por = ele).

## NFs da viagem e canhotos

- `POST /api/frota/viagens/saida` aceita `numeros_nf: ['123','456']` (ou texto "123/456" ou chave de 44 dígitos — a API extrai). Entrega exige pelo menos 1 NF **ou** documento. Cria `por_canhotos` da viagem com `numeros_nf`, `qtd_total = numeros_nf.length || qtd_canhotos`.
- `POST /api/frota/viagens/:id/chegada` aceita `canhotos_recebidos: ['123']` e `canhotos_observacao`. Devolve `{ viagem, conferencia: { esperadas:[..], recebidas:[..], faltando:[..], extras:[..], ok: bool } }`. Atualiza o canhoto (`numeros_nf_entregues`, `qtd_entregue`, `status`).
- `GET /api/canhotos?status=pendentes` → canhotos `pendente|parcial`, cada um com `faltando: [..]`.
- `POST /api/canhotos/:id/baixa` `{ numeros_entregues: [..] | qtd_entregue, recebido_em?, observacao }` → soma às já entregues.
- `POST /api/canhotos` (avulso) aceita `numeros_nf` também.

## Campos novos por registro (telas devem pedir)

Colaboradores (`POST /api/colaboradores`):
- `sentido: ''|'entrada'|'saida'`
- `autorizacao_canal: ''|'whatsapp'|'email'|'pessoalmente'|'telefone'|'outro'`, `autorizacao_confirmada: true|false|null`
- `motivo_categoria: ''|'bloqueio_horario'|'pagando_horas'|'sem_cracha'|'esqueceu_cracha'|'curso_treinamento'|'outro'` + `motivo` (texto)
- crachá opcional quando `motivo_categoria` é `sem_cracha` ou `esqueceu_cracha` (nome obrigatório)
- vestiário: autorizador opcional; nasce concluído
- uniforme: `tipo_vestimenta` texto livre (sugestões: Conjunto, Camisa, Calça, Blusa, Gorro, Jaleco, Calçado)
- táxi: `passageiros: [{ cracha, nome, setor, centro_custo }]` (1 a 6; o primeiro também vai em cracha/nome); `taxi_valor` opcional (vazio = não informado)
- `observacao` em todos os tipos

Pátio (`POST /api/patio/entrada`): `tipo_operacao: ''|'coleta'|'entrega'|'transferencia'|'residuos'|'servico'|'outro'`, `autorizacao_canal`, `observacao`. Visitante: setor visitado opcional. Placa de terceiro: aceita qualquer placa com 5 a 8 letras/números. `POST /api/patio/:id/saida` aceita `saida_em` (hora informada).

Almoxarifado (`POST /api/almoxarifado`): `setor_solicitante`, `nota_sap`, `quantidade` aceita texto ("2 UN", "7.760 Kg"; o original fica em `quantidade_texto`), `observacao`.
- `GET /api/almoxarifado/exportar?mes=YYYY-MM` → .xlsx só das retiradas (gestor, leitura_total, almoxarifado).
- Baixa SAP: gestor ou perfil almoxarifado; recusa se já lançada.

Ocorrências: relato e complementos mantêm quebras de linha. Foto: a tela reduz para JPEG ≤ 1600 px antes de enviar; API recusa > 5 MB com mensagem clara.

## Cadastro de colaboradores (quem ainda não está na base)

- `GET /api/cadastro-colaboradores?busca=` (gestor, operador, leitura_total)
- `POST /api/cadastro-colaboradores` `{ cracha, nome, setor, centro_custo }` (gestor ou operador) — `origem: 'manual'`
- `PUT /api/cadastro-colaboradores/:cracha`, `DELETE ...` (gestor)
- `POST /api/cadastro-colaboradores/importar` (form `planilha`, `gravar=sim`) — relatório do RH (.xlsx): acha colunas por nome (CRACHÁ/MATRÍCULA, NOME, SETOR, CENTRO DE CUSTO). `origem: 'rh'`. Sem `gravar` só confere.
- `GET /api/pessoas/cracha/:cracha` procura em `crachas` e depois em `por_colaboradores`.

## Perfis extras (Cadastros & Equipe)

- `por_operadores.funcao` ('porteiro'|'vigilante') — `POST /api/equipe/operadores` aceita `funcao`.
- `POST /api/equipe/perfis` `{ cracha, nome, papel: 'gerente'|'expedicao'|'almoxarifado' }`, `DELETE /api/equipe/perfis/:cracha/:papel`. `GET /api/equipe` devolve também `perfis`.
- Veículo: `POST /api/frota/veiculos` aceita `situacao` (no_patio|manutencao|inativo); campos vazios não apagam o que já existe.

## Importação das planilhas antigas

`POST /api/importar/planilha` (gestor; form `planilha`, `gravar=sim` opcional; aceita as duas planilhas). Resposta:
`{ importacao: { gravado, abas: [{ aba, destino, lidas, novas, repetidas, ignoradas, avisos: [] }] } }`.
Cada linha tem `chave_importacao` única: reimportar não duplica. `/api/importar/frota` continua (mesma rotina).

## Relatórios mensais (rateios)

`GET /api/relatorios?mes=YYYY-MM` e `GET /api/exportar?mes=YYYY-MM`: mês em Brasília; filtra no banco. Rateio de táxi por CC conta **passageiros** (cada corrida divide o valor, se informado, igualmente entre os passageiros). Exportação traz abas: Frota, KM por placa, Canhotos (com NFs e faltantes), Pátio, Colaboradores, Táxi (passageiros), Rateio Táxi CC, Almoxarifado, Ocorrências, Turnos.
