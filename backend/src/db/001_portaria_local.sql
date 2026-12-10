-- Esquema PostgreSQL local da plataforma Controle de Portaria (Videplast — v2).
-- Aplicado automaticamente na subida do container "api" (idempotente: pode rodar a cada inicialização).

create table if not exists public.por_veiculos (
  placa text primary key check (placa ~ '^[A-Z0-9]{7}$'),
  descricao text not null default '',
  tipo text not null default 'caminhao' check (tipo in ('caminhao', 'carreta', 'utilitario', 'leve', 'outro')),
  ultimo_km integer not null default 0 check (ultimo_km >= 0),
  situacao text not null default 'no_patio' check (situacao in ('no_patio', 'em_viagem', 'manutencao', 'inativo')),
  motorista_padrao text not null default '',
  filial integer not null default 1005,
  observacao text not null default '',
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  atualizado_por text not null default ''
);

create table if not exists public.por_motoristas (
  id bigint generated always as identity primary key,
  cracha text not null default '',
  nome text not null,
  telefone text not null default '',
  cnh_validade date,
  ativo boolean not null default true,
  observacao text not null default '',
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index if not exists por_motoristas_nome on public.por_motoristas (nome);

create table if not exists public.por_turnos (
  id bigint generated always as identity primary key,
  posto text not null default 'Portaria Principal',
  turno text not null default '1º Turno',
  porteiro_cracha text not null default '',
  porteiro_nome text not null default '',
  vigilante_cracha text not null default '',
  vigilante_nome text not null default '',
  status text not null default 'aberto' check (status in ('aberto', 'fechado')),
  aberto_em timestamptz not null default now(),
  aberto_por text not null default '',
  fechado_em timestamptz,
  fechado_por text not null default '',
  observacao_abertura text not null default '',
  observacao_fechamento text not null default ''
);
-- Vigilante substituto do turno: digitado na abertura, não precisa estar cadastrado como operador
alter table public.por_turnos add column if not exists substituto_cracha text not null default '';
alter table public.por_turnos add column if not exists substituto_nome text not null default '';
create unique index if not exists por_turnos_um_aberto_por_posto on public.por_turnos (posto) where status = 'aberto';
create index if not exists por_turnos_data on public.por_turnos (aberto_em desc);

create table if not exists public.por_frota_viagens (
  id bigint generated always as identity primary key,
  placa text not null references public.por_veiculos (placa) on update cascade,
  tipo_viagem text not null default 'entrega' check (tipo_viagem in ('entrega', 'manutencao', 'administrativo')),
  documento text not null default '',
  numeros_nf text[] not null default '{}',
  motorista_nome text not null,
  motorista_cracha text not null default '',
  cliente text not null,
  destino text not null,
  saida_em timestamptz not null default now(),
  chegada_em timestamptz,
  chegada_informada_em timestamptz,
  km_saida integer not null check (km_saida >= 0),
  km_chegada integer check (km_chegada is null or km_chegada >= km_saida),
  km_chegada_informado integer,
  km_rodados integer check (km_rodados is null or km_rodados >= 0),
  minutos_gastos integer check (minutos_gastos is null or minutos_gastos >= 0),
  status text not null default 'aberta' check (status in ('aberta', 'concluida', 'cancelada')),
  portaria_saida text not null default '',
  portaria_chegada text not null default '',
  divergencia_km_motivo text not null default '',
  observacao text not null default '',
  turno_id bigint references public.por_turnos (id) on delete set null,
  registrado_por_cracha text not null default '',
  registrado_por_nome text not null default '',
  registrado_por_funcao text not null default '',
  chave_importacao text unique,
  criado_por text not null default '',
  criado_em timestamptz not null default now(),
  atualizado_por text not null default '',
  atualizado_em timestamptz not null default now(),
  constraint por_frota_chegada_valida check (chegada_em is null or chegada_em >= saida_em)
);
create index if not exists por_frota_viagens_placa on public.por_frota_viagens (placa, saida_em desc);
create index if not exists por_frota_viagens_status on public.por_frota_viagens (status, saida_em desc);
create index if not exists por_frota_viagens_turno on public.por_frota_viagens (turno_id);
create unique index if not exists por_frota_uma_aberta_por_placa on public.por_frota_viagens (placa) where status = 'aberta';

create table if not exists public.por_canhotos (
  id bigint generated always as identity primary key,
  viagem_id bigint references public.por_frota_viagens (id) on delete set null,
  documento text not null,
  chave_nfe text not null default '',
  numeros_nf text[] not null default '{}',
  numeros_nf_entregues text[] not null default '{}',
  placa text not null default '',
  motorista_nome text not null,
  cliente text not null default '',
  qtd_total integer not null default 1 check (qtd_total >= 1),
  qtd_entregue integer not null default 0 check (qtd_entregue >= 0 and qtd_entregue <= qtd_total),
  status text not null default 'pendente' check (status in ('pendente', 'parcial', 'completo')),
  recebido_em timestamptz,
  recebido_por text not null default '',
  observacao text not null default '',
  turno_id bigint references public.por_turnos (id) on delete set null,
  registrado_por_cracha text not null default '',
  registrado_por_nome text not null default '',
  registrado_por_funcao text not null default '',
  chave_importacao text unique,
  criado_por text not null default '',
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index if not exists por_canhotos_status on public.por_canhotos (status, criado_em desc);
create index if not exists por_canhotos_motorista on public.por_canhotos (motorista_nome, status);
create index if not exists por_canhotos_turno on public.por_canhotos (turno_id);
create index if not exists por_canhotos_nfs on public.por_canhotos using gin (numeros_nf);

create table if not exists public.por_patio_acessos (
  id bigint generated always as identity primary key,
  categoria text not null check (categoria in ('terceiro_carga', 'videira', 'visitante', 'onibus')),
  tipo_operacao text not null default '',
  nome_pessoa text not null,
  documento_pessoa text not null default '',
  empresa text not null default '',
  placa text not null default '',
  tipo_veiculo text not null default '',
  destino_setor text not null default '',
  centro_custo text not null default '',
  numero_sap_sige text not null default '',
  autorizador text not null default '',
  autorizacao_canal text not null default '',
  cracha_provisorio text not null default '',
  aso_integracao_valida boolean not null default true,
  lgpd_aceito boolean not null default true,
  turno_onibus text not null default '',
  horario_previsto text not null default '',
  atraso_minutos integer not null default 0,
  entrada_em timestamptz not null default now(),
  saida_em timestamptz,
  status text not null default 'no_patio' check (status in ('no_patio', 'finalizado', 'cancelado')),
  portaria_entrada text not null default '',
  portaria_saida text not null default '',
  observacao text not null default '',
  turno_id bigint references public.por_turnos (id) on delete set null,
  registrado_por_cracha text not null default '',
  registrado_por_nome text not null default '',
  registrado_por_funcao text not null default '',
  chave_importacao text unique,
  criado_por text not null default '',
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index if not exists por_patio_status on public.por_patio_acessos (status, categoria, entrada_em desc);
create index if not exists por_patio_turno on public.por_patio_acessos (turno_id);

create table if not exists public.por_registros_pessoas (
  id bigint generated always as identity primary key,
  tipo text not null check (tipo in ('fora_horario', 'vestiario', 'uniforme', 'taxi')),
  sentido text not null default '' check (sentido in ('', 'entrada', 'saida')),
  cracha text not null default '',
  nome_colaborador text not null,
  setor text not null default '',
  centro_custo text not null default '',
  autorizador text not null default '',
  autorizacao_canal text not null default '',
  autorizacao_confirmada boolean,
  cracha_provisorio text not null default '',
  dupla_batida_confirmada boolean not null default false,
  motivo_categoria text not null default '',
  motivo text not null default '',
  tipo_vestimenta text not null default '',
  taxi_empresa_placa text not null default '',
  taxi_origem text not null default '',
  taxi_destino text not null default '',
  taxi_valor numeric(10, 2) check (taxi_valor is null or taxi_valor >= 0),
  passageiros jsonb not null default '[]'::jsonb,
  entrada_em timestamptz not null default now(),
  saida_baixa_em timestamptz,
  status text not null default 'aberto' check (status in ('aberto', 'concluido')),
  portaria text not null default '',
  observacao text not null default '',
  turno_id bigint references public.por_turnos (id) on delete set null,
  registrado_por_cracha text not null default '',
  registrado_por_nome text not null default '',
  registrado_por_funcao text not null default '',
  chave_importacao text unique,
  criado_por text not null default '',
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index if not exists por_pessoas_tipo on public.por_registros_pessoas (tipo, status, entrada_em desc);
create index if not exists por_pessoas_cc on public.por_registros_pessoas (centro_custo, entrada_em desc);
create index if not exists por_pessoas_turno on public.por_registros_pessoas (turno_id);

create table if not exists public.por_almoxarifado_retiradas (
  id bigint generated always as identity primary key,
  codigo_material text not null,
  descricao_material text not null,
  quantidade numeric(12, 3) not null check (quantidade > 0),
  quantidade_texto text not null default '',
  unidade_medida text not null default 'UN',
  maquina_equipamento text not null,
  setor text not null default '',
  setor_solicitante text not null default '',
  centro_custo text not null default '',
  solicitante_cracha text not null,
  solicitante_nome text not null,
  autorizador text not null default '',
  nota_sap text not null default '',
  retirado_em timestamptz not null default now(),
  baixa_sap_status text not null default 'pendente' check (baixa_sap_status in ('pendente', 'lancado_sap')),
  baixa_sap_documento text not null default '',
  baixa_sap_por text not null default '',
  baixa_sap_em timestamptz,
  portaria text not null default '',
  observacao text not null default '',
  turno_id bigint references public.por_turnos (id) on delete set null,
  registrado_por_cracha text not null default '',
  registrado_por_nome text not null default '',
  registrado_por_funcao text not null default '',
  chave_importacao text unique,
  criado_por text not null default '',
  criado_em timestamptz not null default now()
);
create index if not exists por_almox_sap on public.por_almoxarifado_retiradas (baixa_sap_status, retirado_em desc);
create index if not exists por_almox_cc on public.por_almoxarifado_retiradas (centro_custo, retirado_em desc);
create index if not exists por_almox_turno on public.por_almoxarifado_retiradas (turno_id);

create table if not exists public.por_ocorrencias (
  id bigint generated always as identity primary key,
  categoria text not null default 'seguranca' check (categoria in ('seguranca', 'patrimonio', 'transito_patio', 'rh_conduta', 'equipamento_guarita', 'outros')),
  gravidade text not null default 'baixa' check (gravidade in ('baixa', 'media', 'alta', 'critica')),
  portaria_posto text not null default 'Portaria Principal',
  turno text not null default '1º Turno',
  titulo text not null,
  relato text not null,
  envolvidos text not null default '',
  placa_relacionada text not null default '',
  complementos jsonb not null default '[]'::jsonb,
  foto_caminho text not null default '',
  registrado_em timestamptz not null default now(),
  turno_id bigint references public.por_turnos (id) on delete set null,
  registrado_por_cracha text not null default '',
  registrado_por_nome text not null default '',
  registrado_por_funcao text not null default '',
  chave_importacao text unique,
  criado_por text not null default '',
  criado_por_nome text not null default ''
);
create index if not exists por_ocorrencias_data on public.por_ocorrencias (registrado_em desc);
create index if not exists por_ocorrencias_turno on public.por_ocorrencias (turno_id);

create table if not exists public.por_operadores (
  cracha text primary key,
  nome text not null default '',
  funcao text not null default 'vigilante' check (funcao in ('porteiro', 'vigilante')),
  posto_padrao text not null default 'Portaria Principal',
  turno_padrao text not null default '1º Turno',
  ativo boolean not null default true,
  criado_em timestamptz not null default now()
);

create table if not exists public.por_supervisores (
  cracha text not null,
  nome text not null default '',
  centro_custo text not null,
  criado_em timestamptz not null default now(),
  primary key (cracha, centro_custo)
);

create table if not exists public.por_perfis (
  cracha text not null,
  nome text not null default '',
  papel text not null check (papel in ('gerente', 'expedicao', 'almoxarifado')),
  criado_em timestamptz not null default now(),
  primary key (cracha, papel)
);

create table if not exists public.por_gestores (
  cracha text primary key,
  nome text not null default '',
  criado_em timestamptz not null default now()
);

create table if not exists public.por_colaboradores (
  cracha text primary key,
  nome text not null,
  setor text not null default '',
  centro_custo text not null default '',
  origem text not null default 'manual' check (origem in ('manual', 'rh')),
  ativo boolean not null default true,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  atualizado_por text not null default ''
);
create index if not exists por_colaboradores_nome on public.por_colaboradores (nome);

create table if not exists public.por_ramais (
  id bigint generated always as identity primary key,
  ramal text not null,
  nome text not null default '',
  setor text not null default '',
  observacao text not null default '',
  ativo boolean not null default true,
  chave_importacao text unique,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  atualizado_por text not null default ''
);
create index if not exists por_ramais_setor on public.por_ramais (setor, nome);

create table if not exists public.por_historico (
  id bigint generated always as identity primary key,
  modulo text not null,
  chave text not null,
  acao text not null,
  mudancas jsonb not null default '[]'::jsonb,
  motivo text not null default '',
  quem_cracha text not null default '',
  quem_nome text not null default '',
  quando timestamptz not null default now()
);
create index if not exists por_historico_item on public.por_historico (modulo, chave, quando desc);

-- Tabelas locais opcionais de apoio (compatibilidade total com consultas por crachá/CC)
create table if not exists public.crachas (
  id text primary key,
  nome_completo text not null default '',
  setor text not null default '',
  unidade integer not null default 1005
);

create table if not exists public.centro_de_custo (
  centro_custo text primary key,
  setores text not null default '',
  unidade integer not null default 1005
);

-- Gestores iniciais (TI Videplast)
insert into public.por_gestores (cracha, nome) values ('16348', '') on conflict (cracha) do nothing;
insert into public.por_gestores (cracha, nome) values ('wanderson.oliveira', 'Wanderson') on conflict (cracha) do nothing;
