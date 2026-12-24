# RADAR BUGS — MVP

Aplicação web inicial para monitorar preços de buscas no Mercado Livre e sinalizar possíveis quedas atípicas.

## O que esta versão faz
- Cadastro de termos de busca e preço máximo opcional.
- Consulta à API pública de busca do Mercado Livre.
- Armazenamento local de observações em SQLite.
- Alerta quando o preço cai em relação à mediana de observações anteriores (após pelo menos 3 registros), ou quando atinge o preço máximo definido.
- Notificação opcional por Telegram.

## Limitações importantes
- **Não confirma erro de preço nem garante compra.** Uma queda pode refletir variação de vendedor, modelo, condição, estoque ou anúncio.
- O primeiro monitoramento não tem histórico suficiente para detectar queda percentual.
- Integração Shopee não está implementada. Não use scraping nem contorne controles de acesso; será necessário avaliar API/programa oficial autorizado.
- O token do Mercado Livre é opcional para a consulta básica, mas autenticação OAuth e renovação automática ainda precisam ser implementadas para uso robusto.
- Este MVP não possui autenticação de usuários, proteção CSRF ou hardening de produção. Não exponha publicamente sem essas melhorias.
- O agendador dentro do processo web é adequado apenas para testes pequenos; em produção, use worker separado e banco persistente.

## Rodar localmente
1. Instale Python 3.11+.
2. `python -m venv .venv`
3. Ative o ambiente virtual.
4. `pip install -r requirements.txt`
5. Copie `.env.example` para `.env` e configure as variáveis.
6. `python app.py`
7. Abra `http://localhost:5000`.

## Variáveis
- `SECRET_KEY`: chave secreta da aplicação.
- `ML_ACCESS_TOKEN`: token OAuth do Mercado Livre, se disponível.
- `TELEGRAM_BOT_TOKEN` e `TELEGRAM_CHAT_ID`: opcionais para alertas Telegram.
- `SCAN_INTERVAL_MINUTES`: intervalo entre verificações.
- `RUN_SCHEDULER`: ativa/desativa o agendador.

## Deploy
O `render.yaml` é um ponto de partida para Render. Revise custos, persistência e execução do agendador antes de publicar. Cadastre segredos no painel do provedor, nunca no repositório.
