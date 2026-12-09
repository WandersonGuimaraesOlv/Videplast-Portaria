-- COLE ESTE ARQUIVO INTEIRO NO SQL EDITOR DO SUPABASE (no navegador), NÃO no terminal do servidor.
-- Projeto: Videplast Rio Verde Project (o mesmo do Imobilizados e Celulares). Depois clique em Run.
--
-- Controle de Portaria: tabelas da plataforma. Rodar UMA vez no SQL Editor do Supabase.
-- Pode rodar de novo sem estragar nada (idempotente).
--
-- Só o backend da plataforma acessa estas tabelas, com a chave secret (que ignora o RLS).
-- RLS ligado e sem nenhuma política = ninguém de fora lê nem grava, nem com a chave pública.

-- 1. Cadastro mestre de veículos da frota interna (substitui as abas por placa do CONTROLE VEÍCULOS.xlsx)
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

-- 2. Cadastro de motoristas da frota / agregados recorrentes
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

-- 3. Movimentações de saída e chegada da frota interna
create table if not exists public.por_frota_viagens (
  id bigint generated always as identity primary key,
  placa text not null references public.por_veiculos (placa) on update cascade,
  tipo_viagem text not null default 'entrega' check (tipo_viagem in ('entrega', 'manutencao', 'administrativo')),
  documento text not null default '',
  motorista_nome text not null,
  motorista_cracha text not null default '',
  cliente text not null,
  destino text not null,
  saida_em timestamptz not null default now(),
  chegada_em timestamptz,
  km_saida integer not null check (km_saida >= 0),
  km_chegada integer check (km_chegada is null or km_chegada >= km_saida),
  km_rodados integer check (km_rodados is null or km_rodados >= 0),
  minutos_gastos integer check (minutos_gastos is null or minutos_gastos >= 0),
  status text not null default 'aberta' check (status in ('aberta', 'concluida', 'cancelada')),
  portaria_saida text not null default '',
  portaria_chegada text not null default '',
  divergencia_km_motivo text not null default '',
  observacao text not null default '',
  criado_por text not null default '',
  criado_em timestamptz not null default now(),
  atualizado_por text not null default '',
  atualizado_em timestamptz not null default now(),
  constraint por_frota_chegada_valida check (chegada_em is null or chegada_em >= saida_em)
);
create index if not exists por_frota_viagens_placa on public.por_frota_viagens (placa, saida_em desc);
create index if not exists por_frota_viagens_status on public.por_frota_viagens (status, saida_em desc);
create unique index if not exists por_frota_uma_aberta_por_placa on public.por_frota_viagens (placa) where status = 'aberta';

-- 4. Controle de Canhotos de NF (vinculado ou avulso, com suporte a chave NF-e 44 dígitos)
create table if not exists public.por_canhotos (
  id bigint generated always as identity primary key,
  viagem_id bigint references public.por_frota_viagens (id) on delete set null,
  documento text not null,
  chave_nfe text not null default '',
  placa text not null default '',
  motorista_nome text not null,
  cliente text not null default '',
  qtd_total integer not null default 1 check (qtd_total >= 1),
  qtd_entregue integer not null default 0 check (qtd_entregue >= 0 and qtd_entregue <= qtd_total),
  status text not null default 'pendente' check (status in ('pendente', 'parcial', 'completo')),
  recebido_em timestamptz,
  recebido_por text not null default '',
  observacao text not null default '',
  criado_por text not null default '',
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index if not exists por_canhotos_status on public.por_canhotos (status, criado_em desc);
create index if not exists por_canhotos_motorista on public.por_canhotos (motorista_nome, status);

-- 5. Pátio, Videira/Terceiros (SAP/SIGE), Visitantes e Controle de Ônibus
create table if not exists public.por_patio_acessos (
  id bigint generated always as identity primary key,
  categoria text not null check (categoria in ('terceiro_carga', 'videira', 'visitante', 'onibus')),
  nome_pessoa text not null,
  documento_pessoa text not null default '',
  empresa text not null,
  placa text not null default '',
  tipo_veiculo text not null default '',
  destino_setor text not null,
  centro_custo text not null default '',
  numero_sap_sige text not null default '',
  autorizador text not null default '',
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
  criado_por text not null default '',
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index if not exists por_patio_status on public.por_patio_acessos (status, categoria, entrada_em desc);

-- 6. Colaboradores e Exceções (Fora de Horário, Vestiário, Saindo de Uniforme e Táxi com CC)
create table if not exists public.por_registros_pessoas (
  id bigint generated always as identity primary key,
  tipo text not null check (tipo in ('fora_horario', 'vestiario', 'uniforme', 'taxi')),
  cracha text not null,
  nome_colaborador text not null,
  setor text not null default '',
  centro_custo text not null default '',
  autorizador text not null default '',
  cracha_provisorio text not null default '',
  dupla_batida_confirmada boolean not null default false,
  motivo text not null default '',
  tipo_vestimenta text not null default '',
  taxi_empresa_placa text not null default '',
  taxi_origem text not null default '',
  taxi_destino text not null default '',
  taxi_valor numeric(10, 2) not null default 0 check (taxi_valor >= 0),
  entrada_em timestamptz not null default now(),
  saida_baixa_em timestamptz,
  status text not null default 'aberto' check (status in ('aberto', 'concluido')),
  portaria text not null default '',
  observacao text not null default '',
  criado_por text not null default '',
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index if not exists por_pessoas_tipo on public.por_registros_pessoas (tipo, status, entrada_em desc);
create index if not exists por_pessoas_cc on public.por_registros_pessoas (centro_custo, entrada_em desc);

-- 7. Retirada de Material no Almoxarifado fora de expediente (com fila de baixa SAP)
create table if not exists public.por_almoxarifado_retiradas (
  id bigint generated always as identity primary key,
  codigo_material text not null,
  descricao_material text not null,
  quantidade numeric(12, 3) not null check (quantidade > 0),
  unidade_medida text not null default 'UN',
  maquina_equipamento text not null,
  setor text not null default '',
  centro_custo text not null default '',
  solicitante_cracha text not null,
  solicitante_nome text not null,
  autorizador text not null default '',
  retirado_em timestamptz not null default now(),
  baixa_sap_status text not null default 'pendente' check (baixa_sap_status in ('pendente', 'lancado_sap')),
  baixa_sap_documento text not null default '',
  baixa_sap_por text not null default '',
  baixa_sap_em timestamptz,
  portaria text not null default '',
  observacao text not null default '',
  criado_por text not null default '',
  criado_em timestamptz not null default now()
);
create index if not exists por_almox_sap on public.por_almoxarifado_retiradas (baixa_sap_status, retirado_em desc);
create index if not exists por_almox_cc on public.por_almoxarifado_retiradas (centro_custo, retirado_em desc);

-- 8. Livro de Ocorrências da Guarita (imutável, permite apenas anexar complementos)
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
  criado_por text not null default '',
  criado_por_nome text not null default ''
);
create index if not exists por_ocorrencias_data on public.por_ocorrencias (registrado_em desc);

-- 9. Operadores de Guarita (Vigilantes / Porteiros), Supervisores de CC e Gestores (TI / Patrimonial)
create table if not exists public.por_operadores (
  cracha text primary key,
  nome text not null default '',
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

create table if not exists public.por_gestores (
  cracha text primary key,
  nome text not null default '',
  criado_em timestamptz not null default now()
);

-- 10. Trilha de auditoria e histórico de mudanças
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

-- 11. Ramais da empresa (aba "Ramal" da planilha CONTROLE DIÁRIO)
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

-- 12. Importação das planilhas antigas: cada linha importada guarda uma marca única (aba + conteúdo da linha),
--     para importar de novo sem repetir nada. Registros feitos na tela ficam com a marca vazia (null).
alter table public.por_frota_viagens add column if not exists chave_importacao text;
alter table public.por_canhotos add column if not exists chave_importacao text;
alter table public.por_patio_acessos add column if not exists chave_importacao text;
alter table public.por_registros_pessoas add column if not exists chave_importacao text;
alter table public.por_almoxarifado_retiradas add column if not exists chave_importacao text;
alter table public.por_ocorrencias add column if not exists chave_importacao text;
create unique index if not exists por_frota_viagens_importacao on public.por_frota_viagens (chave_importacao);
create unique index if not exists por_canhotos_importacao on public.por_canhotos (chave_importacao);
create unique index if not exists por_patio_importacao on public.por_patio_acessos (chave_importacao);
create unique index if not exists por_pessoas_importacao on public.por_registros_pessoas (chave_importacao);
create unique index if not exists por_almox_importacao on public.por_almoxarifado_retiradas (chave_importacao);
create unique index if not exists por_ocorrencias_importacao on public.por_ocorrencias (chave_importacao);

-- 13. v2 (01/12/2026): turnos com porteiro e vigilante, perfis, cadastro de colaboradores, NFs da viagem
--     e os campos das planilhas que faltavam (ver docs/ESPECIFICACAO-V2.md)

-- Turnos: um aberto por posto; todo registro aponta para o turno e para quem registrou (porteiro ou vigilante)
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
create unique index if not exists por_turnos_um_aberto_por_posto on public.por_turnos (posto) where status = 'aberto';
create index if not exists por_turnos_data on public.por_turnos (aberto_em desc);

alter table public.por_operadores add column if not exists funcao text not null default 'vigilante';
do $$ begin
  alter table public.por_operadores add constraint por_operadores_funcao check (funcao in ('porteiro', 'vigilante'));
exception when duplicate_object then null; end $$;

-- Perfis extras: gerente (vê tudo), expedição (só frota) e almoxarifado (só retiradas fora de hora)
create table if not exists public.por_perfis (
  cracha text not null,
  nome text not null default '',
  papel text not null check (papel in ('gerente', 'expedicao', 'almoxarifado')),
  criado_em timestamptz not null default now(),
  primary key (cracha, papel)
);

-- Colaboradores que ainda não estão na base de crachás (cadastro manual ou relatório do RH)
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

-- Quem registrou e em qual turno (em todas as tabelas de movimento)
do $$
declare t text;
begin
  foreach t in array array['por_frota_viagens', 'por_canhotos', 'por_patio_acessos', 'por_registros_pessoas', 'por_almoxarifado_retiradas', 'por_ocorrencias']
  loop
    execute format('alter table public.%I add column if not exists turno_id bigint references public.por_turnos (id) on delete set null', t);
    execute format('alter table public.%I add column if not exists registrado_por_cracha text not null default %L', t, '');
    execute format('alter table public.%I add column if not exists registrado_por_nome text not null default %L', t, '');
    execute format('alter table public.%I add column if not exists registrado_por_funcao text not null default %L', t, '');
    execute format('create index if not exists %I on public.%I (turno_id)', t || '_turno', t);
  end loop;
end $$;

-- Viagem: NFs que saíram; valores originais quando a importação precisou corrigir
alter table public.por_frota_viagens add column if not exists numeros_nf text[] not null default '{}';
alter table public.por_frota_viagens add column if not exists km_chegada_informado integer;
alter table public.por_frota_viagens add column if not exists chegada_informada_em timestamptz;

-- Canhotos: lista de NFs esperadas e as que já voltaram
alter table public.por_canhotos add column if not exists numeros_nf text[] not null default '{}';
alter table public.por_canhotos add column if not exists numeros_nf_entregues text[] not null default '{}';
create index if not exists por_canhotos_nfs on public.por_canhotos using gin (numeros_nf);

-- Colaboradores: sentido, canal e categoria da autorização, passageiros do táxi; valor do táxi pode ficar sem informar
alter table public.por_registros_pessoas add column if not exists sentido text not null default '';
alter table public.por_registros_pessoas add column if not exists autorizacao_canal text not null default '';
alter table public.por_registros_pessoas add column if not exists autorizacao_confirmada boolean;
alter table public.por_registros_pessoas add column if not exists motivo_categoria text not null default '';
alter table public.por_registros_pessoas add column if not exists passageiros jsonb not null default '[]'::jsonb;
alter table public.por_registros_pessoas alter column cracha set default '';
alter table public.por_registros_pessoas alter column taxi_valor drop not null;
alter table public.por_registros_pessoas alter column taxi_valor drop default;
do $$ begin
  alter table public.por_registros_pessoas add constraint por_pessoas_sentido check (sentido in ('', 'entrada', 'saida'));
exception when duplicate_object then null; end $$;

-- Pátio: tipo de operação e canal da autorização; destino e empresa podem vir vazios na importação
alter table public.por_patio_acessos add column if not exists tipo_operacao text not null default '';
alter table public.por_patio_acessos add column if not exists autorizacao_canal text not null default '';
alter table public.por_patio_acessos alter column destino_setor set default '';
alter table public.por_patio_acessos alter column empresa set default '';

-- Almoxarifado: setor de quem pediu, nota do SAP e a quantidade como foi escrita
alter table public.por_almoxarifado_retiradas add column if not exists setor_solicitante text not null default '';
alter table public.por_almoxarifado_retiradas add column if not exists nota_sap text not null default '';
alter table public.por_almoxarifado_retiradas add column if not exists quantidade_texto text not null default '';

-- Habilita RLS em todas as tabelas (sem políticas públicas = acesso exclusivo pelo backend via chave secret)
alter table public.por_turnos enable row level security;
alter table public.por_perfis enable row level security;
alter table public.por_colaboradores enable row level security;
alter table public.por_ramais enable row level security;
alter table public.por_veiculos enable row level security;
alter table public.por_motoristas enable row level security;
alter table public.por_frota_viagens enable row level security;
alter table public.por_canhotos enable row level security;
alter table public.por_patio_acessos enable row level security;
alter table public.por_registros_pessoas enable row level security;
alter table public.por_almoxarifado_retiradas enable row level security;
alter table public.por_ocorrencias enable row level security;
alter table public.por_operadores enable row level security;
alter table public.por_supervisores enable row level security;
alter table public.por_gestores enable row level security;
alter table public.por_historico enable row level security;

-- Bucket privado de fotos de ocorrências e pátio (até 5 MB por imagem)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('portaria-fotos', 'portaria-fotos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

-- Primeiros gestores (mesmo padrão da plataforma Celulares e Chips)
insert into public.por_gestores (cracha, nome) values ('16348', '') on conflict (cracha) do nothing;
insert into public.por_gestores (cracha, nome) values ('wanderson.oliveira', 'Wanderson') on conflict (cracha) do nothing;

-- Conferência final: deve mostrar tabelas 16, bucket 1 e gestores 2
select 'tabelas' as item, count(*)::text as valor from information_schema.tables
 where table_schema = 'public' and table_name like 'por\_%'
union all select 'bucket', count(*)::text from storage.buckets where id = 'portaria-fotos'
union all select 'gestores', count(*)::text from public.por_gestores;
