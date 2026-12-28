# Aseprite MCP Server

Servidor Model Context Protocol (MCP) de código aberto em TypeScript que conecta clientes de IA (como Google Gemini, Claude Desktop e outros clientes compatíveis com MCP) ao editor de pixel art Aseprite.

> [!NOTE]
> **Projeto Comunitário Não Oficial:** Este projeto é desenvolvido de forma independente pela comunidade e **não é afiliado, patrocinado ou endossado** pelos criadores do Aseprite (David Capello / Igara Studio S.A.).

O servidor permite inspecionar sprites, ler pixels, editar imagens, controlar camadas, frames e animações, validando cada alteração por meio de previews PNG gerados pelo motor do Aseprite. A comunicação com o Aseprite ocorre via WebSocket loopback local por meio de um script bridge em Lua, sem emulação de cliques de mouse e com políticas estritas de proteção de arquivos.

Fluxo principal:

```text
Observar -> analisar -> editar -> inspecionar novamente -> corrigir
```

---

## Recursos principais

- **Inspeção visual rica**: previews em PNG com escala nearest-neighbor, réguas de coordenadas e grades customizáveis.
- **Leitura precisa de pixels**: formatos hexadecimal (`#RRGGBBAA`), RGBA, indexado e compacto otimizado para economia de tokens.
- **Edição em lote e Undo atômico**: operações em lote agrupadas em uma única entrada de histórico de Undo.
- **151 ferramentas MCP tipadas**: pixels, formas, referências locais, arquivos, camadas/grupos, frames/tags, cels, slices, seleções, tilesets/tilemaps, preview animado, revisão visual, análise de pixel art, tween, smear, aprovação humana, pintura ao vivo, ações direcionais e exportação para engines.
- **Estrutura nativa do Aseprite**: cels vinculados, grupos aninhados, pivôs/nine-patch, blend modes, merge/flatten e exportação avançada por tag, intervalo e camada.
- **Cada mudança no sprite certo**: toda resposta diz de qual sprite aberto ela fala (`documentId`) e em qual versão (`revision`). Se você troca de aba, fecha o arquivo ou pinta algo no meio do caminho, a ferramenta seguinte é recusada sem alterar nada, até o agente olhar de novo. Clicar em outra camada ou em outro frame não atrapalha: a pintura continua onde o agente viu, e a resposta diz a camada e o frame.
- **Ciclo visual incremental**: preview opcional após mutações, filmstrip, onion skin, comparação exata entre frames, checkpoints e histórico de alterações por revisão.
- **Qualidade de pixel art**: lint heurístico, CIEDE2000, análise de paleta, rampas com hue shift e dithering Bayer determinístico.
- **Segurança de arquivos**: contenção estrita de caminhos (`ASEPRITE_ALLOWED_PATHS`), política no-clobber por padrão (`overwrite: true` explícito) e validação de arquivo esperado no salvamento.
- **Bridge autenticado e versionado**: só conversam entre si os programas do mesmo usuário, com prova mútua de um token criado na instalação; compatibilidade de protocolo verificada.
- **Superfície configurável**: modo somente leitura e seleção de toolsets para reduzir risco e custo de descoberta.
- **Mock Bridge em memória**: possibilita testes de integração rápidos e headless sem necessidade de abrir a interface do Aseprite.
- **Transporte padrão stdio**: mensagens de protocolo MCP isoladas em `stdout` e registros de diagnóstico em `stderr`.
- **Conexão persistente compartilhada**: um daemon local invisível mantém o único socket do Aseprite, enquanto todas as instâncias stdio entram como pares autenticados e podem abrir ou encerrar sem derrubar a conexão do editor.

---

## Arquitetura

```text
Cliente MCP (Gemini / Claude / outros)
    |
    | MCP sobre stdio
    v
Aseprite MCP Server (Node.js/TypeScript)
    |
    | par autenticado do daemon local
    v
Daemon persistente (Node.js; loopback por padrão)
    ^
    | iniciado pela extensão empacotada
Bridge Lua no Aseprite (aseprite-bridge.lua)
    |
    v
Documento ativo no Aseprite
```

O servidor registra as ferramentas MCP, valida parâmetros de entrada e encaminha comandos em envelopes correlacionados por ID ao bridge Lua. Antes de aceitar comandos, servidor e bridge concluem um handshake `hello`/`hello_ack` com versão, sessão, capacidades e revisão. Uma sessão reconectada pode pedir ressincronização e consultar alterações estruturadas desde uma revisão conhecida.

---

## Requisitos

- **Node.js**: versão 18.0.0 ou superior.
- **npm**: gerenciador de pacotes incluso no Node.js.
- **Aseprite**: versão v1.2.30+ ou v1.3+ com suporte à API WebSocket em Lua.
- **PowerShell**: para execução dos scripts de conveniência no Windows.

---

## Instalação rápida

### Usuário final: extensão recomendada

No Aseprite, abra **Edit > Preferences > Extensions > Add Extension** e selecione o arquivo `aseprite-mcp-bridge.aseprite-extension` distribuído com o projeto. Ao abrir o editor, a extensão inicia o bridge e o daemon local empacotado; a janela do editor passa por `Starting bundled MCP server`, `Connecting` e `Connected`.

Isso elimina copiar o Lua e abrir um terminal para iniciar o bridge. O Node.js continua necessário como runtime local, e o cliente de IA ainda precisa apontar para `dist/index.js` uma vez, conforme a seção de configuração do cliente MCP.

> Antes de editar, execute `aseprite_status` e confirme `connected: true`.

### Desenvolver ou empacotar a extensão

Clone o repositório e navegue até a pasta:

```bash
git clone https://github.com/Zythenth/MCP-Aseprite.git
cd MCP-Aseprite
```

### Windows (instalação de desenvolvimento ou script legado)

No PowerShell:

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
.\install.ps1
```

O script `install.ps1`:
1. Verifica Node.js >= 18 e npm;
2. Instala as dependências via `npm ci --ignore-scripts --no-audit --no-fund`;
3. Compila o projeto TypeScript gerando `dist/`;
4. Executa a suíte de testes (a menos que `-SkipTests` seja informado);
5. Verifica que servidor e bridge declaram a mesma versão de protocolo;
6. Copia `lua/aseprite-bridge.lua` para `%APPDATA%\Aseprite\scripts` caso o Aseprite seja detectado (ou se `-InstallLuaToAseprite` for fornecido) e confere o SHA-256 da cópia.

### Instalação manual (Todas as plataformas)

```bash
npm ci --ignore-scripts --no-audit --no-fund
npm run build
npm test
```

O ponto de entrada compilado será gerado em `dist/index.js`.

---

## Instalação do Bridge no Aseprite

### Extensão em um clique (recomendado)

Para gerar o pacote a partir do código-fonte, execute `npm run build` e `npm run package:extension`. O resultado é `dist/aseprite-mcp-bridge.aseprite-extension`. No Aseprite, use **Edit > Preferences > Extensions > Add Extension** e selecione esse arquivo. A extensão inclui o daemon compilado e a dependência WebSocket, inicia-o localmente quando o editor abre e mantém uma pequena janela com `Starting bundled MCP server`, `Connecting`, `Connected` ou reconexão. Não é necessário copiar Lua nem abrir um terminal para iniciar o bridge.

> A extensão não baixa executáveis: o runtime Node.js já instalado continua sendo um requisito. Use `ASEPRITE_NODE_PATH` somente se `node` não estiver no `PATH`. O daemon inicia no host/porta já configurados e permanece em loopback por padrão; ela não abre portas públicas.

### Script avulso (legado)

Caso o script não tenha sido copiado automaticamente pelo instalador:

1. Abra o Aseprite;
2. Acesse o menu **File > Scripts > Open Scripts Folder**;
3. Copie o arquivo `lua/aseprite-bridge.lua` para dentro da pasta aberta;
4. No Aseprite, clique em **File > Scripts > Rescan Scripts Folder**;
5. Execute **File > Scripts > aseprite-bridge**.

O diálogo do bridge exibirá o estado da conexão (`Connecting...`, `Connected` ou `Disconnected (Reconnecting...)`). Ele tenta se conectar ao servidor em `127.0.0.1:PORT` e reconecta automaticamente. Se a retomada nativa do WebSocket não abrir uma sessão em até seis segundos, o bridge substitui a conexão automaticamente; não é necessário clicar em **Reconnect**.

Inspeções de canvas e previews retornados pelas ferramentas de pintura são transportados em memória e não precisam gravar PNG temporário. Na primeira exportação ou preview temporal que precise gravar GIF/PNG, o Aseprite ainda pode pedir autorização de arquivo. Depois de conferir que o caminho exibido é exatamente o `aseprite-bridge.lua` instalado na pasta de scripts, marque **Give full trust to this script** e confirme **Give Script Full Access** para não repetir a confirmação a cada saída. Não conceda essa confiança a outro script ou a uma cópia cuja origem você não verificou.

> [!IMPORTANT]
> **Não edite o arquivo `lua/aseprite-bridge.lua` para alterar a porta.** A porta é lida da variável de ambiente `ASEPRITE_PORT`. Como o Aseprite é um processo independente, configure essa variável no ambiente do sistema ou do usuário e reinicie o Aseprite.

---

## Configuração de Segurança e Ambiente

### 1. Política de Acesso a Arquivos (`ASEPRITE_ALLOWED_PATHS`)

Para impedir que comandos abram ou salvem arquivos fora das pastas do seu projeto, o servidor restringe operações de arquivo às raízes configuradas em `ASEPRITE_ALLOWED_PATHS`:

- **Formato**: lista de caminhos absolutos existentes separados por `;` no Windows ou `:` em ambientes POSIX.
- **Padrão**: sem a variável, vale a pasta em que o cliente iniciou o servidor. Se ela for a raiz do disco ou uma pasta do sistema, nenhuma pasta é permitida: o servidor funciona, e as ferramentas de arquivo pedem para configurar a variável.
- **Contenção e Symlinks**: links simbólicos que apontam para arquivos dentro das raízes permitidas são resolvidos e aceitos; links simbólicos que apontam para fora das raízes são bloqueados. Alvos de salvamento não podem ser symlinks existentes.
- **Extensões**: `.ase`, `.aseprite` e `.png` para leitura (`open_sprite`) e gravação (`save_sprite_as`); exclusivamente `.png` para `export_png`.
- **PNG não guarda projeto**: `save_sprite_as` em `.png` é recusado quando o sprite tem mais de uma camada, mais de um frame ou tags. Use `save_project` para o projeto e `export_png` para a imagem. Ao abrir uma imagem numerada, `open_sprite` abre só o arquivo pedido; com `asAnimation: true`, abre a sequência inteira.
- **Proteção No-Clobber**: `save_sprite_as` e `export_png` nunca sobrescrevem arquivos existentes por padrão. Para sobrescrever intencionalmente, é necessário passar o parâmetro `overwrite: true`.
- **Salvamento Seguro (`save_sprite`)**: a ferramenta `save_sprite` não recebe caminho do usuário. Ela salva no arquivo já associado ao sprite ativo, que o servidor consulta com `aseprite_status` e repassa em `expectedFilePath`, para o bridge recusar se o sprite ativo mudou.
- **Gravação conferida**: salvamentos e exportações passam por um arquivo temporário na mesma pasta. O servidor relê o arquivo inteiro e só então o coloca no lugar do anterior, em um passo. Com disco cheio, pasta protegida ou arquivo cortado, a resposta é erro, o arquivo anterior continua igual e o sprite segue marcado como não salvo.

- **Conferência em três pontos**: o servidor MCP confere o caminho, o daemon confere de novo antes de repassar o comando, seguindo links, e a extensão confere antes de gravar. Vale para todos os arquivos gerados, inclusive `.tres`, `.json` e exportações em lote.
- **Regras para qualquer programa**: cada servidor MCP informa as suas pastas ao conectar, e o daemon as aplica. Para limitar também outros programas que usem o seu token, defina `ASEPRITE_DAEMON_ALLOWED_PATHS` e `ASEPRITE_DAEMON_READ_ONLY` nas variáveis de ambiente do usuário. Elas só restringem: vale o que estiver nas duas listas.

### 1.1. Raiz do projeto (`ASEPRITE_PROJECT_ROOT`)

`ASEPRITE_PROJECT_ROOT` define a base para caminhos relativos de referências, projetos e exports. Ela deve ser um diretório absoluto existente contido em uma das raízes de `ASEPRITE_ALLOWED_PATHS`; quando omitida, usa a primeira raiz autorizada.

- `references/heroi.png` é resolvido sob a raiz do projeto, nunca sob uma pasta arbitrária do computador.
- `find_reference_images` faz busca limitada por profundidade, quantidade de resultados e total de entradas; não percorre links simbólicos.
- `load_reference_image` aceita PNG, JPEG e WebP, valida tamanho e dimensões antes da decodificação e não altera o documento ativo.
- `save_project` grava somente `.aseprite`, preserva exatamente um nome fornecido e mantém no-clobber por padrão.

### 2. Autenticação da conexão local

A extensão, o daemon e os servidores MCP só conversam com quem conhece o token de acesso do usuário. Não há modo sem autenticação e, na instalação comum, não há nada a configurar.

- **Onde fica:** em `.aseprite-mcp/bridge-token`, na pasta do usuário (`%USERPROFILE%` no Windows). O primeiro programa que precisa dele cria um valor aleatório de 32 bytes. No Linux e no macOS, só o usuário pode ler o arquivo; no Windows, valem as permissões da pasta do usuário.
- **Como é usado:** o token não trafega. Cada lado envia um número aleatório e responde com um HMAC que cobre o papel (extensão ou cliente), a porta e os dois números. A extensão e o servidor MCP conferem o daemon antes de dizer qualquer coisa: um programa que ocupe a porta não recebe dados nem comandos.
- **Navegadores:** toda conexão aberta por uma página é recusada, venha de onde vier.
- **Permissão no Aseprite:** na primeira vez, o editor pergunta se o script pode ler o arquivo do token. Confira o caminho do script e marque **Give full trust to this script**.
- **Trocar o token:** `npm run setup:token -- --rotate`. O novo valor vale para as próximas conexões; reinicie o Aseprite e o cliente MCP.
- **Token próprio (opcional):** `ASEPRITE_BRIDGE_TOKEN`, com 16 a 128 caracteres de `[A-Za-z0-9._~-]`, substitui o arquivo. Ele precisa ter o mesmo valor para o Aseprite e para o cliente MCP. Gere um com:
  ```bash
  node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
  ```
- **Limite:** o token separa usuários, páginas e programas alheios. Um programa que já roda com a sua conta pode ler os seus arquivos, inclusive este.

#### Atualizar de uma versão sem autenticação

1. Instale a extensão nova no Aseprite (ou rode `install.ps1` de novo, se usa o script avulso).
2. Feche o Aseprite e o cliente MCP e encerre o processo `node` do daemon antigo; reiniciar o computador também serve.
3. Abra o Aseprite e aceite a leitura do token.

Se uma das partes ainda for antiga, a conexão é recusada, e `aseprite_status` e a janela da extensão dizem qual delas atualizar.

### 3. Modo somente leitura e toolsets

- `ASEPRITE_READ_ONLY=1` não registra ferramentas que alteram o sprite ou gravam arquivos. Inspeção, análise, abertura de documento e escolha de camada e frame permanecem disponíveis. O daemon também recusa os comandos que alteram ou gravam.
- `ASEPRITE_TOOLSETS` recebe uma lista separada por vírgulas. Valores aceitos: `core`, `visual`, `editing`, `files`, `shapes`, `layers`, `frames`, `palette`, `cels`, `slices`, `selection`, `tiles`, `animation`, `pixel-art`, `review` e `library`.
- `ASEPRITE_MCP_WORK_DIR` muda a pasta do trabalho em andamento, que é `~/.aseprite-mcp/work`. Vazia, nada é guardado em disco. A pasta tem imagens do sprite, só o seu usuário a lê, e o que fica 30 dias sem uso é apagado. Nenhuma ferramenta grava nela nem em `~/.aseprite-mcp`, mesmo dentro de uma pasta liberada. Se algo não puder ser guardado, `get_live_painting_status` e `get_animation_workflow` dizem em `notKept`.
- `core` (`aseprite_status`) é sempre incluído. O valor ausente, vazio ou `all` ativa todos os conjuntos.

Exemplo enxuto para um agente revisor:

```powershell
.\start.ps1 -ReadOnly -Toolsets visual,palette,animation,pixel-art,review
```

### 4. Agente em VM, WSL ou LAN privada

O padrão é sempre loopback. Para um agente em VM/WSL/LAN, habilite explicitamente `ASEPRITE_REMOTE_MODE=true`, use um `ASEPRITE_HOST` IPv4 privado (somente `10/8`, `172.16/12` ou `192.168/16`), um token de pelo menos 32 caracteres e uma allowlist de IPs privados em `ASEPRITE_REMOTE_PEERS`. O bridge rejeita bind público, wildcard e DNS, e o daemon rejeita qualquer cliente que não esteja na allowlist mesmo com token válido.

```powershell
$env:ASEPRITE_REMOTE_MODE = "true"
$env:ASEPRITE_HOST = "192.168.1.10"
$env:ASEPRITE_REMOTE_PEERS = "192.168.1.42"
$env:ASEPRITE_BRIDGE_TOKEN = "gere-um-token-url-safe-com-pelo-menos-32-caracteres"
```

Não configure encaminhamento de porta no roteador. Para redes fora da LAN, use uma VPN privada que forneça endereços privados e inclua o IP do agente na allowlist.

### 4. Limites operacionais

O servidor limita payloads do bridge, comandos pendentes, dimensões de canvas, pixels por lote, frames de filmstrip/spritesheet, tamanho do checkpoint e cardinalidade da análise de paleta. Esses limites são proteções contra consumo acidental de memória/CPU; não constituem uma sandbox para processos locais já comprometidos.

### 5. Biblioteca de arte (`ASEPRITE_LIBRARY_ROOT`)

Guarda a arte do projeto por versão, com a decisão de uma pessoa sobre cada uma. Sem a variável, as ferramentas da biblioteca não aparecem.

1. Escolha uma pasta, copie `examples/library.json` para dentro dela com o nome `library.json` e ajuste o projeto, as facções e as pastas.
2. Defina `ASEPRITE_LIBRARY_ROOT` com o caminho absoluto e inclua a mesma pasta em `ASEPRITE_ALLOWED_PATHS`.

- **Só a variável escolhe a pasta.** Nenhuma ferramenta recebe outro caminho, e links que saem dela são recusados.
- **Uma versão nunca muda.** Ela nasce inteira ou não nasce, com hash de cada arquivo e da arte. Correção é versão nova.
- **Só a biblioteca grava no que é dela.** Salvar ou exportar por cima de versão, cópia oficial, referência ou regra é recusado por qualquer ferramenta. Abrir e pintar a arte aprovada é livre: salve em outro lugar e envie com `library_submit`. As outras pastas do projeto continuam livres.
- **O estado é calculado, não escrito.** Não existe campo "aprovado" para editar. Se a arte ou a ficha mudar depois da decisão, a aprovação deixa de valer.
- **Peças de teste** (`trial`) ficam em outra pasta e nunca vão para o lugar oficial.
- **Limite:** quem tem acesso à pasta pode escrever os arquivos à mão. Os hashes mostram alteração e engano, mas não provam quem decidiu.

### 6. Perfil do projeto (`ASEPRITE_PROJECT_PROFILE`)

Diz como a arte do projeto tem de ser: tamanhos de tela, direções, faixa de quadros de cada ação, cores por facção, nomes, categorias, âncoras e eventos. O servidor aponta o que está diferente, com o quadro e o pixel, e não corrige nem recusa nada.

1. Copie `examples/project-profile.json` para a pasta do seu projeto e ajuste. Só `format` e `project` são obrigatórios: o que não estiver no arquivo não é conferido.
2. Defina `ASEPRITE_PROJECT_PROFILE` com o caminho absoluto do arquivo. Nenhuma ferramenta recebe outro caminho.

- `tagName` monta o nome das tags com `{action}` e `{direction}`, e `directionNames` troca `N`, `NE` e as outras pelos nomes do projeto.
- `types` tem os nomes do campo `type` da biblioteca. Um tipo sem `directions` usa a ação como nome da tag, e sem `actions` aceita qualquer animação.
- Facção sem `colors` aceita qualquer cor. `sharedColors` vale para todas.
- `delivery` diz para onde a arte aprovada vai, a partir de `ASEPRITE_PROJECT_ROOT`. Quando a pessoa clica em Aprovar, a imagem e o atlas, com âncoras e eventos, são copiados e conferidos por hash. Com `source`, o `.aseprite` vai junto. Sem esse clique, ou se a versão mudou depois dele, nada é copiado. Peça de teste nunca vai. Um arquivo que outra pessoa mudou na pasta do jogo não é sobrescrito, e cópia de conflito de sincronização vira aviso em `library_verify`. `library_repair` envia o que faltar.
- Com a biblioteca ligada, o que sai do perfil aparece na janela em que a pessoa decide e em `library_verify`, que confere de novo as versões em vigor quando o perfil muda.

---

## Configuração do Cliente MCP

### Exemplo Mínimo (Padrão)

No arquivo de configuração do seu cliente MCP (por exemplo, `gemini-mcp-config.json` ou configuração do Claude Desktop):

```json
{
  "mcpServers": {
    "aseprite": {
      "command": "node",
      "args": [
        "C:/caminho/para/MCP-Aseprite/dist/index.js"
      ],
      "env": {
        "ASEPRITE_PORT": "32123",
        "ASEPRITE_ALLOWED_PATHS": "C:/Projetos/PixelArt",
        "ASEPRITE_PROJECT_ROOT": "C:/Projetos/PixelArt"
      }
    }
  }
}
```

### Exemplo com múltiplas raízes

```json
{
  "mcpServers": {
    "aseprite": {
      "command": "node",
      "args": [
        "C:/caminho/para/MCP-Aseprite/dist/index.js"
      ],
      "env": {
        "ASEPRITE_PORT": "32123",
        "ASEPRITE_ALLOWED_PATHS": "C:/Projetos/PixelArt;D:/Assets/Sprites",
        "ASEPRITE_PROJECT_ROOT": "C:/Projetos/PixelArt"
      }
    }
  }
}
```

### Skill de projeto para Gemini/Antigravity

O repositório inclui a skill `aseprite` em `.agents/skills/aseprite/SKILL.md`. O Antigravity descobre automaticamente skills de workspace versionadas quando o projeto é aberto pela raiz, permitindo que todas as pessoas que clonarem o repositório usem o mesmo fluxo seguro de criação, revisão e salvamento.

Depois de conectar o servidor MCP `aseprite`, atualize as customizações ou reinicie o Antigravity e inicie o pedido com:

```text
/aseprite

Crie uma animação no Aseprite usando exclusivamente as ferramentas aseprite/.
```

A skill proíbe o uso de Python, terminal e scripts auxiliares para gerar pixels, exige edição por coordenadas explícitas, preview, análise temporal, revisão e verificação dos arquivos finais. Ela complementa as instruções enviadas automaticamente pelo próprio servidor MCP.

> [!IMPORTANT]
> **Várias conversas compartilham o mesmo bridge persistente.** A extensão inicia o daemon local ao abrir o Aseprite; cada cliente stdio mantém sua própria sessão MCP e entra como par desse daemon. O daemon permanece ativo depois que as conversas terminam, portanto o socket do Aseprite não é derrubado quando uma tarefa fecha. Novas conversas apenas reutilizam a conexão existente. Uma porta ocupada por outro programa ou um token divergente continua sendo rejeitada e reavaliada automaticamente. Duas conversas podem mexer no mesmo sprite: uma alteração feita sobre uma versão que a outra já mudou é recusada até uma nova leitura, tween, smear, linha do tempo direcional e espelhamento entram inteiros ou não entram, num passo só de desfazer, e uma etapa de pintura ao vivo reserva o sprite até terminar.

---

## Execução Manual e Scripts

Para diagnóstico standalone (não junto com um cliente MCP configurado), execute:

```bash
npm start
```

No Windows via PowerShell:

```powershell
# Execução standalone explícita
.\start.ps1 -ManualBridgeServer

# Especificando porta, diretórios autorizados e a raiz para caminhos relativos
.\start.ps1 -ManualBridgeServer -Port 32123 -AllowedPaths @("C:\Projetos\PixelArt") -ProjectRoot "C:\Projetos\PixelArt"

# Execução com Mock Bridge (headless, sem Aseprite)
.\start.ps1 -ManualBridgeServer -Mock

# Revisão sem mutações, expondo apenas conjuntos necessários
.\start.ps1 -ManualBridgeServer -ReadOnly -Toolsets visual,palette,animation,pixel-art,review
```

> [!TIP]
> **Segurança de Segredos no Terminal:** Evite passar `-BridgeToken` como argumento de linha de comando para não gravar segredos no histórico do shell (`Get-History`, `.bash_history`) ou na listagem de processos do sistema. Prefira sempre definir a variável de ambiente `$env:ASEPRITE_BRIDGE_TOKEN` na sessão do terminal ou nas variáveis de ambiente de usuário antes de executar o script.

---

## Resumo das Ferramentas MCP

O conjunto completo contém **151 ferramentas únicas**. Para reduzir o contexto enviado ao modelo, exponha somente os toolsets necessários.

### Convenções dos parâmetros

- Toda ferramenta recusa parâmetros que não conhece e indica o nome mais próximo.
- Cada conceito tem um nome só: `layerName`, `frameNumber`, `tagName` e `pixels`. Os nomes antigos (`name` ou `layer` para a camada, `frameIndex`, `frame`, `tag` e `points`) ainda são aceitos, com um aviso em `warnings`.
- Uma camada é escolhida pelo nome ou pelo `layerId`, que toda leitura traz, em qualquer parâmetro de camada ou grupo. O `layerId` vale enquanto o sprite está aberto: o Aseprite dá outros quando o arquivo é reaberto. Duas camadas podem ter o mesmo nome: a criação avisa, e escolher pelo nome repetido é recusado com os identificadores de cada uma.
- `layerIndex` conta de 1, de baixo para cima, com os grupos, e é o mesmo em toda leitura e em toda escrita. `stackIndex` e `targetIndex` contam de 1 dentro do grupo. Em versões anteriores, `layerIndex` e o `targetIndex` de `move_layer` contavam de 0, e as leituras usavam `index`, `flatIndex` e `uuid`.
- A resposta de quem pinta ou muda um cel traz `layer` e `frameNumber` e, quando o cel é vinculado, `alsoChangedFrames` com os outros frames que mudaram junto. `unlink_cel` separa um frame antes de pintar.
- Cores são sempre `#RGB`, `#RGBA`, `#RRGGBB` ou `#RRGGBBAA`.
- Em sprites indexados e em tons de cinza, uma cor que o sprite não pode guardar vira a mais próxima, e a resposta traz a troca em `approximatedColors`. Um sprite indexado novo começa com o índice 0 transparente e 32 cores.

### Inspeção Visual e Leitura
- `select_document`: volta para outro sprite aberto, pelo `documentId`. `aseprite_status` lista os abertos em `openDocuments`.
- `aseprite_status`: Estado da conexão, arquivo ativo, tamanho do canvas, camada e frame selecionados e revisão atual.
- `get_sprite_info`: Estrutura hierárquica de camadas, frames, opacidades e blend modes.
- `inspect_sprite`: Preview PNG combinado com matriz de dados de pixels.
- `get_canvas`: Renderiza o canvas completo ou uma camada isolada como PNG.
- `get_pixel_grid`: Extração matricial de pixels (formatos hex, rgba ou compact).
- `get_pixel_grid_preview`: Visualização ampliada com réguas de coordenadas e grade de pixels.

### Edição de Pixels e Formas
- `set_pixels`: Aplicação de pixels em lote com Undo atômico.
- `set_pixel`: Aplicação de pixel único.
- `erase_pixels`: Limpeza de pixels para transparência (`#00000000`).
- `draw_line`, `draw_rectangle`, `draw_ellipse`: Rasterização de formas geométricas.
- `flood_fill`, `replace_color`: Preenchimento por tolerância e substituição de cores.
- `undo`, `redo`: Controle do histórico de edição.

### Camadas, grupos e composição

- Básico: `list_layers`, `create_layer`, `rename_layer`, `delete_layer`, `select_layer`, `set_layer_visibility`, `set_layer_opacity`, `move_layer`, `create_group`.
- Hierarquia: `list_layer_tree`, `move_layer_to_group`, `ungroup_layer`.
- Composição: `set_layer_blend_mode`, `merge_down_layer`, `flatten_layers`.

### Frames, tags e inspeção de animação

- Frames/tags: `list_frames`, `select_frame`, `create_frame`, `duplicate_frame`, `move_frame`, `delete_frame`, `set_frame_duration`, `set_frame_durations`, `create_tag`, `list_tags`, `update_tag`, `delete_tag`.
- Revisão: `get_onion_skin`, `get_filmstrip`, `compare_frames`, `inspect_animation`, `render_animation_preview`.
- `inspect_animation` combina frames, durações, tags, repetição, ordem efetiva de playback, camadas e cobertura de cels em uma resposta estruturada.
- `render_animation_preview` retorna um contact sheet PNG na ordem de playback, com `previewId`, timing, FPS médio e revisão observada, sem abrir nada no editor. Com `includeGif: true`, traz também um GIF reproduzível.
- GIF só guarda durações em passos de 10 ms, a partir de 20 ms. O servidor ajusta a cópia exportada, distribui o arredondamento para manter o tempo total e informa a diferença em `timingAdjusted`. As durações do sprite não mudam.
- Tags aceitam `forward`, `reverse`, `pingpong` e `pingpong_reverse`; `repeats: 0` representa loop contínuo.

### Cels, slices e seleções

- Cels: `get_cel`, `create_cel`, `copy_cel`, `move_cel`, `delete_cel`, `set_cel_position`, `set_cel_opacity`, `link_cel`, `unlink_cel`. Por segurança, `move_cel` move o cel entre frames da mesma camada; para copiar entre camadas, use `copy_cel`.
- Slices: `list_slices`, `get_slice`, `create_slice`, `update_slice`, `delete_slice`, incluindo centro nine-patch e pivô.
- Seleção persistente: `get_selection`, `set_selection`, `clear_selection`, `invert_selection`. `set_selection` oferece substituição, união, subtração e interseção retangulares.

### Tilesets e tilemaps

- `list_tilesets`, `create_tileset`, `delete_tileset`, `get_tile`, `set_tile_pixels`.
- `create_tilemap_layer`, `get_tilemap`, `set_tiles`, incluindo índices e flags de espelhamento X/Y/diagonal.

### Pixel art, checkpoints e waivers

- `lint_pixel_art`: encontra pixels soltos, falha no contorno, banding, pillow shading, cores quase iguais ou fora de uma paleta (`palette`), borda meio transparente e emenda de tile (`asTile`). Devolve recortes ampliados do que cada aviso aponta. `warning` pede uma olhada, `info` é só observação, e `notEvaluated` diz o que não foi avaliado. Nada é corrigido sozinho.
- `analyze_palette`, `find_perceptual_palette_color`, `generate_palette_ramp`, `apply_ordered_dither`.
- `create_review_checkpoint`, `list_review_checkpoints`, `compare_review_checkpoint`, `delete_review_checkpoint`.
- `add_lint_waiver`, `list_lint_waivers`, `delete_lint_waiver`. Checkpoints e waivers pertencem ao sprite ativo.

### Perfil do projeto

- `check_project_profile`, só com [`ASEPRITE_PROJECT_PROFILE`](#6-perfil-do-projeto-aseprite_project_profile): compara o sprite ativo com o perfil e diz cada diferença com os quadros e os primeiros pixels. Com `showRules`, só devolve as regras, para ler antes de desenhar. `export_engine_assets` usa os nomes de direção do perfil no atlas e avisa de âncora ou evento que não está nele.

### Biblioteca de arte

Só com [`ASEPRITE_LIBRARY_ROOT`](#5-biblioteca-de-arte-aseprite_library_root).

- `library_query`: para consultar antes de desenhar. Mostra a arte aprovada mais próxima do que será feito, numa folha numerada, e por que versões anteriores foram recusadas. Imagens de fora só vêm com `includeExternal`, sempre separadas das originais.
- `library_add_reference`: arquiva uma imagem de fora com origem e licença. Ela entra como licença não confirmada, só para consulta, e nunca vira arte aprovada. Só uma pessoa confirma a licença, na ficha.
- `library_submit`: congela o sprite ativo como versão nova, que espera a decisão de uma pessoa. As âncoras do sprite e os eventos de `events` vão junto e aparecem na janela da decisão. Guarda separado o que o servidor mediu e o que o agente opina. Não aprova nada.
- `library_propose_standard`: arquiva uma regra ou preferência, com a fonte e, se der, um limite que o servidor confere. Só vale depois que uma pessoa confirma. A consulta mostra as regras em vigor e, separado, o que a arte aprovada tem em comum, que nunca vira regra sozinho.
- `library_request_decision`: abre no Aseprite a fila do que espera uma pessoa, uma entidade depois da outra. Mostra a versão nova em movimento, a que está em vigor ao lado, o que o programa mediu e, separado, o que o agente opina. Recusar e pedir mudanças exigem motivo e comentário, que aparecem na próxima consulta. A aprovada vai para o lugar oficial e substitui a anterior, que fica no histórico. Regras propostas são confirmadas na mesma janela.
- `library_expect`, `library_take_next` e `library_progress`: para uma lista longa de peças. A primeira arquiva o que o projeto precisa, a segunda entrega a próxima peça e marca quem pegou, e a terceira conta quantas são esperadas, em andamento, submetidas, devolvidas, aprovadas ou deixadas de lado. O estado sai dos arquivos: depois de uma queda, o mesmo `worker` recebe de volta a peça que tinha na mão, e dois agentes nunca recebem a mesma. Peça parada há mais de 24 horas volta para a fila.
- `library_verify` compara cada arquivo com a ficha e não muda nada. `library_repair` refaz o índice e as cópias oficiais que faltam, e nunca escreve por cima de cópia editada por alguém.

### Workflow de animação e edição atômica

- `batch_animation_edits` valida antecipadamente uma lista fechada de operações de pixels, posição/opacidade de cel e duração; uma execução efetiva forma uma única transação de Undo e respeita limites de payload, operações, frames e pixels.
- O workflow decide pelo que o servidor mede na arte: o plano tem a mesma quantidade de frames da animação, cada pose-chave tem um frame só dela, e a prévia e `analyze_animation_temporal` são da revisão atual. Os campos descritivos do plano são opcionais.
- Análise da referência, revisão das poses, autoavaliação e QA de outro agente são opiniões. Elas aparecem em `opinions`, podem deixar um ponto em aberto e nunca aprovam nada. Dizer depois que está tudo certo, com a arte igual, não fecha o ponto.
- `analyze_animation_temporal` compara cada frame com os outros: tamanho e silhueta, pulo, peça que some ou muda de cor por um ou dois frames, furo, contorno perdido, quadro misturado, pixel solto, pé que desliza (com `locomotion`), emenda do loop e tempo. Devolve o frame com problema recortado entre os vizinhos, com hash da seleção e da revisão analisada. Sombra no chão e objeto solto ao lado do corpo são julgados à parte. Uma peça que muda pouco de tamanho, ou que outras cobrem, pode passar. Animação grande é analisada em outra thread.
- Aviso da análise, achado crítico ou alto, categoria em atenção e QA com ressalva ficam em `openPoints` e impedem a conclusão. Um ponto se fecha quando a arte muda e a medida passa, ou quando a pessoa aprova a arte com ele escrito na janela. Qualquer mutação invalida a prévia, a análise e o aceite.
- `create_pixel_art_tween` gera intermediários entre duas poses-chave movendo clusters 4-conectados da mesma cor; não mistura alfa, redimensiona ou suaviza pixels. Os frames produzidos exigem inspeção com `get_canvas`, preview temporal e QA.
- `create_smear_frame` insere um único frame de smear nítido entre keyframes normais, calculando a direção a partir dos limites ocupados e preservando as poses original e final.
- `request_human_approval` abre uma janela no Aseprite com a arte ampliada e em movimento, uma direção ao lado da outra, e os botões `Aprovar`, `Pedir mudanças`, `Recusar` e `Decidir depois`. Só o clique da pessoa decide: nenhuma ferramenta tem um parâmetro para isso, e fechar no X é decidir depois. O que o agente escreveu aparece separado, como texto da IA.
- O recibo vale para os pixels, as durações e a ordem que estavam na tela. Mudar um pixel invalida; prévia, salvamento e troca de aba não. `export_animation` com `final: true` confere isso de novo antes de gravar. `list_human_approvals` mostra o que foi decidido e o que ainda espera, também depois de reiniciar o servidor ou o Aseprite.

### Ações direcionais

- `plan_directional_animation` compõe o plano para caminhada, corrida, idle, ataque corpo a corpo/à distância, hit, morte, dash, cast e interação em 4 ou 8 direções. Ele produz nomes de tags, timing, poses, eventos de engine e critérios de QA com base em frames, FPS, passada e estilo; hit aceita opcionalmente força máxima de recoil e tipo de dano.
- `create_directional_animation_timeline` duplica uma pose-base para criar os slots editáveis de cada direção e suas tags. Os slots não são declarados como arte final: o agente deve desenhar as poses indicadas antes da revisão.
- `generate_directional_animation_from_key_poses` cria automaticamente todos os frames finais para cada direção a partir de duas ou mais poses-chave já desenhadas para aquela direção. Ele preserva pixels nítidos com interpolação de clusters 4-conectados da mesma cor, registra quais intermediários foram produzidos e pede inspeção visual antes do export.
- `analyze_directional_animation` verifica tags, timing, frames repetidos, bounds, jitter, paleta, loop, pontos exatos de contato para detectar foot sliding, contatos contra uma linha de chão, amplitude vertical e trilhas explícitas das duas mãos para confirmar balanço alternado. Na corrida, `walkReference` verifica que FPS e passada superam os da caminhada, e `walkContactFrameCount` comprova contato com o chão mais curto. Com `pxPerFrame`, também confere se o pé de apoio desliza nas vistas E e W.
- `assess_directional_mirroring` exige uma decisão explícita para espada em uma mão, texto, cicatrizes, iluminação ou equipamento assimétrico. `mirror_directional_animation` só espelha depois dessa aprovação e cria um novo tag sem sobrescrever o original.
- Os eventos retornados pelo plano (`impact`/`shot`, `final_pose`, `dash_*`, `cast_*` e `interaction_contact`) incluem os frames por direção e podem ser encaminhados diretamente ao parâmetro `events` de `export_engine_assets`.
- Interações exigem `targetHeightPx`, `targetOffsetX` e `targetOffsetY`, evitando templates cegos para objetos em alturas ou posições diferentes.

> Fluxo curto: `plan_directional_animation` → key poses/timeline → preview + análise → decisão explícita antes do espelhamento.

### Modo pintura ao vivo

- `start_live_painting` inicia um processo observável e devolve o PNG inicial. Ele aceita as etapas `sketch`, `blocks`, `silhouette`, `line`, `base_colors`, `shadows`, `details` e `polish`, além de velocidade e modo comentário.
- Para cada etapa, o agente deve chamar `begin_live_painting_stage`, fazer exatamente uma mutação atômica no Aseprite e chamar `complete_live_painting_stage`. A conclusão retorna o PNG atualizado, de modo que a construção fica visível no canvas e registrada no log.
- `pause_live_painting`, `continue_live_painting`, `cancel_live_painting`, `set_live_painting_speed` e `undo_live_painting_stage` fornecem os controles do processo. Enquanto ativo, o MCP bloqueia edições fora da etapa aberta; cada etapa contém uma única transação do Aseprite para que o Undo da etapa seja seguro. Cancelar não apaga silenciosamente a arte já feita.
- `get_live_painting_status`, `list_live_painting_snapshots`, `get_live_painting_snapshot` e `render_live_painting_replay` permitem acompanhar e revisar o log visual. São guardados até 16 snapshots e 64 MiB por processo.
- O trabalho em andamento (pintura ao vivo, workflow de animação, referências, checkpoints e waivers) pertence a cada sprite. Ele espera enquanto outra aba está ativa, continua com `select_document` e sobrevive ao reinício do servidor e do Aseprite. Quando o arquivo é reaberto, a pintura volta pausada e `continue_live_painting` diz se o sprite ainda é o do último snapshot; prévias e revisões da animação precisam ser refeitas.
- A velocidade é uma recomendação de espaçamento entre snapshots visíveis: `slow` 900 ms, `normal` 350 ms e `fast` 100 ms. Com `commentaryMode: true`, cada etapa exige uma explicação curta do agente.

### Arquivos e exportação

- `find_reference_images`: localiza PNG, JPEG e WebP por nome somente em diretórios autorizados, com busca recursiva limitada.
- `load_reference_image`: retorna a imagem de referência, dimensões, formato, transparência, hash e análise de paleta sem trocar o sprite ativo.
- `new_sprite`, `open_sprite`, `save_sprite`, `save_sprite_as`, `save_project`, `export_png`, `resize_canvas`.
- `export_sprite_sheet`: exporta por tag ou intervalo explícito, filtra camadas e organiza frames horizontalmente, verticalmente ou em grade, respeitando direção da tag, escala, espaçamento e no-clobber.
- `export_animation`: exporta a ordem efetiva de uma tag ou intervalo como GIF, spritesheet, sequência PNG ou PNG único. A sequência PNG usa nomes determinísticos e remove arquivos novos já escritos se uma execução no-clobber falhar parcialmente. Com `final: true`, exige a aprovação da pessoa e, quando o workflow ativo é estrito ou com `strictWorkflowValidation: true`, a conclusão do workflow; o resultado traz a prévia, a análise e os pontos aceitos. Sem isso o arquivo é gravado normalmente e a resposta diz `delivery: "draft"`, como em `export_png`, `export_sprite_sheet` e `batch_export_sprites`.
- `export_engine_assets`: gera um spritesheet PNG, `SpriteFrames` do Godot 4 (`.tres`) e um atlas (`.engine.json`, `formatVersion: 2`) com o recorte, a duração, as âncoras e os eventos de cada frame, e a ordem, a direção e a repetição de cada tag. Todas as posições estão em pixels da imagem, então um programa remonta tudo só com os dois arquivos. Quando todas as tags têm o mesmo tamanho, cada uma ocupa uma linha da folha; nos outros casos ela fica o mais quadrada possível. Uma folha leva até 1024 frames e 16384 pixels de lado, o que cobre 8 direções de 32 frames. Os arquivos citam uns aos outros só pelo nome. O `SpriteFrames` não guarda âncoras nem eventos, e a Unity importa o próprio `.aseprite`, não este JSON.
- Âncoras são slices com pivô, como o pé ou a ponta da arma. No Aseprite, uma pessoa arrasta a slice em cada frame. O agente escreve as posições no campo `data` da slice, como em `1:12,20 5:13,20` (frame, x e y na tela do sprite), e cada uma vale até a próxima. A direção vem do fim do nome da tag, como em `walk_NE`. O `.engine.json` diz se a arte é final (`humanApprovalId` de uma aprovação de todas as tags) ou rascunho.
- `batch_export_sprites`: processa até 256 arquivos `.ase`/`.aseprite` sob um diretório autorizado, exporta PNG ou spritesheet em escalas inteiras (por exemplo, 1x/2x/4x), aplica no-clobber e não mexe nos sprites abertos: cada arquivo é lido do disco e fechado em seguida. O resultado avisa quando um deles está aberto com alterações não salvas. Se o lote for interrompido, a mesma chamada continua de onde parou: só conta como pronto o arquivo que está no lugar, com o conteúdo que foi anotado e com a fonte sem mudança.
- APNG é rejeitado antes de qualquer comando ao bridge; nenhum PNG estático é apresentado falsamente como APNG. A decisão é intencional: a [documentação oficial de exportação](https://www.aseprite.org/docs/exporting/), a [CLI oficial](https://www.aseprite.org/docs/cli/) e o [registro atual de formatos do Aseprite](https://github.com/aseprite/aseprite/blob/main/src/app/file/file_formats_manager.cpp) não expõem um encoder APNG. Adicionar um encoder Node de terceiros ampliaria a superfície de dependências e manutenção sem suporte nativo verificável; a interface mantém `apng` apenas para retornar uma incompatibilidade explícita e estável.

Ferramentas destrutivas exigem `confirm: true`; gravações em caminho existente exigem `overwrite: true`. Mutações com `returnPreview: true` retornam a imagem como conteúdo MCP sem repetir o base64 no bloco textual.

---

## Testes e integração contínua

- Testes unitários, de contrato, integração e E2E executados pelo Vitest; a configuração falha se uma seleção de testes não encontrar casos.
- O mock cobre o protocolo, recuperação incremental e as estruturas expostas pelas ferramentas.
- `test/real/aseprite-api-smoke.lua` valida contratos críticos dentro de um processo Aseprite real, incluindo as APIs usadas por cópia/movimentação de cels, reordenação e duração de frames, atualização/exclusão de tags e Undo/Redo atômico.
- O workflow de CI executa Node.js 18/20/22 e os sistemas Linux, Windows e macOS; um job separado compila a versão do Aseprite fixada no workflow e roda o smoke test real.
- O smoke local real depende de um executável Aseprite disponível; os testes headless do Node não substituem essa validação da API Lua.

---

## Solução de problemas

### O bridge permanece desconectado no Aseprite
1. Confirme que a extensão está instalada e que o diálogo exibiu `Connected`. Ela inicia o daemon local automaticamente ao abrir o Aseprite.
2. Verifique se a porta coincide (`ASEPRITE_PORT`, padrão `32123`).
3. Leia o estado na janela da extensão e em `aseprite_status`. Eles dizem quando a outra parte é de outra versão, usa outro token ou quando outro programa ocupou a porta.
4. Se você definiu `ASEPRITE_BRIDGE_TOKEN`, confirme que o valor é o mesmo para o Aseprite e para o cliente MCP, ou remova a variável dos dois e reinicie-os.

### Erro de acesso negado em operações de arquivo
- Se receber `Access denied: path is outside allowed roots`, `No folder is allowed yet` ou `PATH_NOT_ALLOWED`, adicione o diretório do arquivo à variável `ASEPRITE_ALLOWED_PATHS`.
- Certifique-se de que os caminhos em `ASEPRITE_ALLOWED_PATHS` sejam absolutos e usem `;` como separador no Windows.
- Para usar caminhos relativos, defina `ASEPRITE_PROJECT_ROOT` dentro de uma das raízes autorizadas.

### A ferramenta responde que nada foi feito
- `REVISION_CHANGED`: o sprite mudou depois da última leitura, por você ou por outro cliente. O agente precisa olhar de novo antes de alterar.
- `DOCUMENT_NOT_ACTIVE`: outra aba está ativa. Volte para o sprite, ou peça ao agente para usar `select_document`.
- `DOCUMENT_CLOSED`: o sprite foi fechado. O mesmo arquivo, aberto de novo, conta como outro sprite.
- `DOCUMENT_REQUIRED`: o agente tentou alterar antes de olhar qualquer sprite nesta conversa.

### Arquivo já existe e não é salvo
- Por padrão, o servidor adota a política no-clobber. Ao salvar em um arquivo existente via `save_sprite_as` ou exportar via `export_png`, inclua `"overwrite": true` nos argumentos da ferramenta.

---

## Licença

Distribuído sob a licença MIT. Consulte o arquivo [LICENSE](LICENSE) para obter mais informações.
