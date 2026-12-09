# Controle de Portaria — regras do projeto

- Respostas, documentação e mensagens de commit/PR em **português do Brasil**.
- Nunca colocar dados reais no repositório (nomes completos de colaboradores/motoristas, placas reais da frota, CPFs, notas fiscais reais ou fotos). Os testes e o modo de demonstração local usam dados sintéticos (`backend/tests/support`). Os dados reais entram pela tela **Relatórios e Planilhas > Importar** ou pelo cadastro da plataforma.
- Nunca colocar chaves no código: o `.env` fica só no servidor (`cp env.exemplo .env && chmod 600 .env`).

## Regras de negócio (padrão Videplast — Filial 1005 Rio Verde)

- Plataforma própria publicada em `/portaria/` atrás do **Portal de Acesso** (`auth_request /_acesso/portaria` no Nginx, cabeçalho `X-Usuario`). Substitui integralmente as planilhas **CONTROLE VEÍCULOS.xlsx** (abas por placa) e **CONTROLE DIÁRIO.xlsx** (10 rotinas operacionais da guarita).
- **Papéis de acesso**:
  - **Gestor (`por_gestores` — TI / Gestão)**: acesso total, cadastro da frota/motoristas/operadores/supervisores, correção/cancelamento justificado, importação/exportação `.xlsx` e relatórios consolidados/rateios.
  - **Operador de Guarita (`por_operadores` — Vigilantes)**: operação completa do Painel da Guarita, saídas e chegadas da frota, entradas e saídas de terceiros/visitantes/ônibus, baixa de canhotos NF, controles de colaboradores (fora de horário, vestiário, uniforme, táxi), retiradas de almoxarifado fora de expediente e registro de ocorrências.
  - **Supervisor (`por_supervisores`)**: consulta e acompanhamento dos registros vinculados aos centros de custo (`1005...`) sob sua responsabilidade (táxis, funcionários fora de horário, vestiário, saída de uniforme e retiradas de almoxarifado) e baixa de lançamento SAP quando aplicável.
- **Frota interna (`por_veiculos` e `por_frota_viagens`)**:
  - Ao abrir uma saída, o `km_saida` é sugerido a partir do `ultimo_km` do veículo. Se for menor que o `ultimo_km`, exige justificativa de divergência; se for maior ou igual, segue direto.
  - Não permite abrir nova saída para veículo que já está `em_viagem` nem para motorista que já consta em viagem aberta.
  - Na chegada, bloqueia `chegada_em < saida_em` e `km_chegada < km_saida`. Calcula `km_rodados = km_chegada - km_saida` e `minutos_gastos` no servidor (evitando KM negativo ou estouro de 24h do Excel) e atualiza `ultimo_km` do veículo.
  - Em viagens do tipo `entrega`, exige número de documento (`DOC` / `SIGE`) e alerta visualmente se o motorista possui canhotos de NF pendentes de viagens anteriores.
- **Pátio e Logística (`por_patio_acessos` e `por_canhotos`)**:
  - Entradas de `videira` e `terceiro_carga` exigem número `SAP / SIGE`.
  - Visitantes registram autorizador, empresa, crachá provisório opcional e aceite do termo LGPD.
  - Controle de ônibus registra turno, linha/empresa, horário previsto e calcula atraso automaticamente.
  - Canhotos aceitam chave de acesso da NF-e (44 dígitos via leitor de código de barras USB, extraindo o número da NF automaticamente) ou número de documento/romaneio.
- **Colaboradores e Exceções (`por_registros_pessoas`)**:
  - Centros de custo conferidos no cadastro `centro_de_custo` da filial (`FILIAL`, 1005); prefixo `1007...` é ajustado automaticamente para `1005...`.
  - Crachás numéricos consultam `crachas` no Supabase para autopreencher nome e setor.
  - Em `fora_horario`, registra crachá provisório e confirmação da dupla batida (crachá próprio + provisório), mantendo o item em aberto até a devolução do provisório.
  - Em `taxi`, vincula obrigatoriamente ao centro de custo para geração automática do relatório mensal de rateio.
- **Almoxarifado Fora de Hora (`por_almoxarifado_retiradas`)**:
  - Registra código do material, descrição, quantidade, máquina/equipamento, setor/CC e solicitante, entrando na fila `pendente` até conferência e baixa do documento no SAP (`lancado_sap`).
- **Livro de Ocorrências (`por_ocorrencias`)**:
  - Cronológico e **imutável**: após gravado, ninguém apaga ou edita o relato original; apenas novos **complementos** identificados com data/hora e autor podem ser anexados.
- **Auditoria (`por_historico`)**: toda alteração cadastral, estorno ou baixa administrativa grava quem fez, quando, mudanças e motivo.

## Estrutura

```
backend/src/
├── app.js                       # rotas (/api/...), criarApp({ repo })
├── server.js, config.js
├── lib/supabase.js
└── modules/
    ├── dados/                   # repositório Supabase (produção) e arquivo/memória (dev/testes)
    ├── identidade/              # X-Usuario → { cracha, nome, gestor, operador, ccs }
    ├── centros-custo/           # cadastro oficial de CCs da filial 1005 (Supabase + fallback local)
    ├── frota/                   # veículos, motoristas e viagens (saída/chegada/validações de KM)
    ├── patio/                   # terceiros (SAP/SIGE), visitantes, ônibus e canhotos NF
    ├── pessoas/                 # fora de horário, vestiário, saída de uniforme e táxi (rateio CC)
    ├── almoxarifado/            # retiradas fora de expediente e fila de baixa SAP
    ├── ocorrencias/             # livro de ocorrências imutável com complementos
    ├── relatorios/              # painel guarita, indicadores, rateio táxi e importar/exportar .xlsx
    ├── equipe/                  # operadores de guarita, supervisores de CC e gestores TI
    └── shared/                  # erros, validações, datas e utilitários
frontend/src/
├── app/ (App.jsx, estilos.css, config.js)
├── modules/
│   ├── guarita/                 # Painel operacional em tempo real + lançamento rápido + leitor barras
│   ├── frota/                   # Frota interna (saídas, chegadas, placas, KM)
│   ├── patio/                   # Videira/Terceiros, Visitantes, Ônibus e Canhotos NF
│   ├── pessoas/                 # Fora de horário, Vestiário, Uniformes e Táxi
│   ├── almoxarifado/            # Retirada emergencial e baixa SAP
│   ├── ocorrencias/             # Livro de ocorrências e complementos
│   ├── relatorios/              # Fechamentos, rateio por CC e Importar/Exportar Excel
│   └── equipe/                  # Cadastros mestres e permissões
└── shared/ (api.js, formatadores.js, Modal.jsx, MensagemStatus.jsx)
supabase/001_portaria.sql        # tabelas por_*, índices, RLS e bucket portaria-fotos
portaria-instalar.sh             # script de teste, publicação Nginx, Portal de Acesso e publicador
local/rodar_local.py             # servidor SQLite local (Python 3.12) para homologação imediata no Windows
```
