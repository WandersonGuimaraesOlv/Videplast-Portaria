# Controle de Portaria — Videplast

Plataforma web própria que substitui integralmente as planilhas **CONTROLE VEÍCULOS.xlsx** (abas por placa) e **CONTROLE DIÁRIO.xlsx** (10 rotinas operacionais da guarita), seguindo o padrão arquitetural e visual do **Portal de Aplicações da Videplast** (Filial 1005 — Rio Verde).

## O que a plataforma substitui

| Aba / Planilha antiga | Módulo na Plataforma | Validações e Automações |
| :-- | :-- | :-- |
| **12 abas de Placas** (`CONTROLE VEÍCULOS.xlsx`) | **Frota Interna** | Cadastro mestre único de placas; puxa automaticamente o último KM como próximo KM de saída; impede KM menor/negativo; calcula duração em dias/horas reais (> 24h); alerta se o motorista tem canhoto NF pendente. |
| **Videira e Terceiros** | **Pátio & Canhotos NF** | Bloqueia entrada de carga/transferência sem número **SAP / SIGE**. |
| **Visitantes** | **Pátio & Canhotos NF** | Registro de empresa, autorizador interno, crachá provisório e confirmação do termo LGPD / ASO. |
| **Controle Ônibus** | **Pátio & Canhotos NF** | Controle por turno com cálculo automático de minutos de atraso frente ao horário previsto. |
| **Controle de Canhotos NF** | **Pátio & Canhotos NF** | Suporte a leitor de código de barras USB: ao bipar a chave de 44 dígitos da NF-e, extrai o número da nota sozinho; controla baixa parcial ou total. |
| **Funcionários fora de horário** | **Colaboradores & Táxi** | Autocompleta nome/setor pelo crachá (`crachas`), vincula crachá provisório e exige confirmação da regra de dupla batida, ficando em aberto até a devolução. |
| **Controle Vestiário** | **Colaboradores & Táxi** | Entrada e saída fora de horário com autorizador e motivo. |
| **Funcionários saindo de uniforme** | **Colaboradores & Táxi** | Registro por tipo de vestimenta e estatística automática por setor/centro de custo. |
| **Táxi** | **Colaboradores & Táxi** | Vínculo obrigatório com o cadastro oficial `centro_de_custo` (`1005...`, convertendo `1007...` automaticamente) e geração pronta do **Rateio Mensal de Táxi**. |
| **Retirada material Almoxarifado** | **Almoxarifado (Fora de Hora)** | Código SAP, quantidade, máquina e setor/CC, mantendo fila pendente até o lançamento do documento de baixa no SAP. |
| **Ocorrências - Registros** | **Livro de Ocorrências** | Registro cronológico **imutável** por turno/posto com foto opcional; permite apenas anexar complementos identificados. |

## Quem faz o quê

| Papel | Onde é configurado | O que pode fazer |
| :-- | :-- | :-- |
| **Gestor (TI / Patrimonial)** | `por_gestores` (aba *Cadastros & Equipe*) | Acesso completo, cadastro de placas/motoristas/operadores/supervisores, cancelamento justificado, importar `CONTROLE VEÍCULOS.xlsx` e exportar fechamento `.xlsx`. |
| **Operador de Guarita (Vigilante)** | `por_operadores` (aba *Cadastros & Equipe*) | Painel ao vivo da Guarita, saídas/chegadas da frota, entradas/saídas de pátio, baixa de canhotos NF, controles de colaboradores, almoxarifado fora de hora e livro de ocorrências. |
| **Supervisor de Centro de Custo** | `por_supervisores` (aba *Cadastros & Equipe*) | Consulta os registros dos seus centros de custo (`1005...`), acompanha o rateio de táxi e confirma baixas do SAP. |

## Como testar agora mesmo no Windows (SQLite local, sem instalar nada)

Como esta máquina Windows já possui Python 3.12 nativo, você pode testar a aplicação completa localmente com banco **SQLite** imediato:

1. Dê duplo clique em `Iniciar_Local_SQLite.bat` (ou rode `python local/rodar_local.py`).
2. Abra `http://localhost:8098` no navegador (com seletor rápido no topo para alternar entre visão de **Gestor TI**, **Operador de Guarita** e **Supervisor de CC** durante a homologação).

## Como publicar no servidor da Videplast (`Z:\` / Ubuntu + Supabase + Portal de Acesso)

1. No navegador, abra o **SQL Editor do Supabase** (*Videplast Rio Verde Project*), cole o conteúdo inteiro de [supabase/001_portaria.sql](supabase/001_portaria.sql) e clique em **Run**.
2. Copie esta pasta para `Z:\portaria-novo` e `portaria-instalar.sh` para `Z:\portaria-instalar.sh`.
3. No terminal do servidor Linux:
   ```bash
   sed -i 's/\r$//' ~/portaria-instalar.sh
   bash ~/portaria-instalar.sh ver
   bash ~/portaria-instalar.sh testar
   bash ~/portaria-instalar.sh criar-repo
   bash ~/portaria-instalar.sh instalar
   bash ~/portaria-instalar.sh nginx
   bash ~/portaria-instalar.sh portal cadastrar
   bash ~/portaria-instalar.sh no-ar
   ```
4. Após instalado, qualquer novo commit na branch `main` será publicado automaticamente a cada 2 minutos pelo `~/publicador.sh`.
