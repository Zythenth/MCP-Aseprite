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
- **162 ferramentas MCP tipadas**: pixels, formas, referências locais, arquivos, camadas/grupos, frames/tags, cels, slices, seleções, tilesets/tilemaps, preview animado, revisão visual, análise de pixel art, tween, smear, aprovação humana, pintura ao vivo, ações direcionais e exportação para engines.
- **Estrutura nativa do Aseprite**: cels vinculados, grupos aninhados, pivôs/nine-patch, blend modes, merge/flatten e exportação avançada por tag, intervalo e camada.
- **Cada mudança no sprite certo**: toda resposta diz de qual sprite aberto ela fala (`documentId`) e em qual versão (`revision`). Se você troca de aba, fecha o arquivo ou pinta algo no meio do caminho, a ferramenta seguinte é recusada sem alterar nada, até o agente olhar de novo. Clicar em outra camada ou em outro frame não atrapalha: a pintura continua onde o agente viu, e a resposta diz a camada e o frame.
- **Ciclo visual incremental**: preview opcional após mutações, filmstrip, onion skin, comparação exata entre frames, checkpoints e histórico de alterações por revisão.
- **Qualidade de pixel art**: lint heurístico, CIEDE2000, análise de paleta, rampas com hue shift e dithering Bayer determinístico.
- **Segurança de arquivos**: contenção estrita de caminhos (`ASEPRITE_ALLOWED_PATHS`), política no-clobber por padrão (`overwrite: true` explícito) e validação de arquivo esperado no salvamento.
- **Bridge autenticado e versionado**: só conversam entre si os programas do mesmo usuário, com prova mútua de um token criado na instalação; compatibilidade de protocolo verificada.
- **Superfície configurável**: 51 ferramentas por padrão, conjuntos para o resto e modo somente leitura.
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

- **Node.js** 18 ou mais novo, com o npm que vem nele.
- **Git**, para baixar o projeto. Sem ele, use **Code > Download ZIP** na página do repositório.
- **Aseprite** v1.2.30+ ou v1.3+ com a API WebSocket em Lua. Um Aseprite compilado sem WebSocket não serve, e a janela da extensão avisa.
- **PowerShell**, só para os scripts de conveniência no Windows.

---

## Instalação rápida

São três partes: o servidor, a extensão no Aseprite e a configuração do cliente de IA. O projeto já vem compilado.

### 1. Servidor

```bash
git clone https://github.com/Zythenth/MCP-Aseprite.git
cd MCP-Aseprite
npm ci --omit=dev --ignore-scripts --no-audit --no-fund
```

No Windows, use o **Prompt de Comando**: o PowerShell pode recusar o `npm` até a política de scripts mudar. O `install.ps1`, mais abaixo, faz esta parte e a próxima.

### 2. Extensão no Aseprite

1. Abra **Edit > Preferences > Extensions > Add Extension** e escolha `dist/aseprite-mcp-bridge.aseprite-extension`, da pasta que você baixou. Confirme em **Install**.
2. O Aseprite avisa que o script quer executar um comando: é o `node` com o `daemon.js` da própria extensão. Confira o caminho, marque **Give full trust to this script** e clique em **Give Script Full Access**. Sem essa marca, ele pergunta de novo a cada arquivo, a começar pelo do token de acesso.
3. A janela **Aseprite MCP Bridge** termina em `Connected`. Antes disso ela mostra outras mensagens por um instante, inclusive `Is Node.js installed?`.

Nas próximas vezes, basta abrir o Aseprite. Se a janela ficar parada em `Is Node.js installed?`, o Aseprite não achou o Node.js: veja `ASEPRITE_NODE_PATH` em [Extensão em um clique](#extensão-em-um-clique-recomendado).

### 3. Cliente de IA

Aponte o cliente para `dist/index.js` e diga em que pastas ele pode mexer. O bloco pronto está em [Configuração do Cliente MCP](#configuração-do-cliente-mcp), com o caminho do [Antigravity](#antigravity).

### 4. Conferir

Com o Aseprite aberto, peça ao agente: "chame `aseprite_status`". A resposta certa tem `connected: true`. Depois: "crie um sprite de 16x16, pinte um quadrado vermelho no meio e salve como `teste.aseprite`". O quadrado aparece no Aseprite, e o arquivo, na pasta do projeto.

### Atualizar

Feche o Aseprite e o cliente de IA, traga a versão nova com `git checkout -f main` e `git pull`, que descartam o que você tiver mudado nos arquivos do projeto, repita o `npm ci` da parte 1 e instale a extensão de novo por cima.

### Windows com o `install.ps1`

Com o Aseprite já aberto alguma vez neste computador, e agora fechado, no Prompt de Comando, dentro da pasta do projeto:

```bat
powershell -ExecutionPolicy Bypass -File install.ps1 -SkipTests
```

O script `install.ps1`:
1. Verifica Node.js >= 18 e npm;
2. Instala as dependências via `npm ci --ignore-scripts --no-audit --no-fund`;
3. Compila o projeto TypeScript gerando `dist/`;
4. Executa a suíte de testes (a menos que `-SkipTests` seja informado);
5. Verifica que servidor e bridge declaram a mesma versão de protocolo;
6. Instala a extensão em `%APPDATA%\Aseprite\extensions\aseprite-mcp-bridge` caso o Aseprite seja detectado (ou se `-InstallLuaToAseprite` for fornecido) e confere o SHA-256 da ponte instalada.

### Desenvolver

```bash
npm ci --ignore-scripts --no-audit --no-fund
npm run build
npm test
```

O ponto de entrada compilado será gerado em `dist/index.js`.

---

## Instalação do Bridge no Aseprite

### Extensão em um clique (recomendado)

Para gerar o pacote a partir do código-fonte, execute `npm run build` e `npm run package:extension`. O resultado é `dist/aseprite-mcp-bridge.aseprite-extension`. No Aseprite, use **Edit > Preferences > Extensions > Add Extension** e selecione esse arquivo. A extensão inclui o daemon compilado e a dependência WebSocket, inicia-o localmente quando o editor abre e mostra o estado numa pequena janela no canto. Fechar a janela não encerra nada: ela volta por **File > Scripts > Aseprite MCP Bridge**, e o botão **Disconnect** é o que desliga a conexão. Não é necessário copiar Lua nem abrir um terminal para iniciar o bridge.

> A extensão não baixa executáveis: o runtime Node.js já instalado continua sendo um requisito. Use `ASEPRITE_NODE_PATH` somente se `node` não estiver no `PATH`. O daemon inicia no host/porta já configurados e permanece em loopback por padrão; ela não abre portas públicas.

### Script avulso (legado)

Só para quem não pode usar a extensão. O `install.ps1` instala a extensão e apaga a cópia avulsa que versões antigas dele deixavam, para não haver duas pontes de versões diferentes.

1. Abra o Aseprite;
2. Acesse o menu **File > Scripts > Open Scripts Folder**;
3. Copie o arquivo `lua/aseprite-bridge.lua` para dentro da pasta aberta;
4. No Aseprite, clique em **File > Scripts > Rescan Scripts Folder**;
5. Execute **File > Scripts > aseprite-bridge**.

O diálogo do bridge exibirá o estado da conexão (`Connecting...`, `Connected` ou `Disconnected (Reconnecting...)`). Ele tenta se conectar ao servidor em `127.0.0.1:PORT` e reconecta automaticamente. Quando o servidor cai e volta, o bridge tenta de novo a cada segundo por dez vezes, e depois a cada seis segundos; não é necessário clicar em **Reconnect**.

Inspeções de canvas e previews retornados pelas ferramentas de pintura são transportados em memória e não precisam gravar PNG temporário. Na primeira exportação ou preview temporal que precise gravar GIF/PNG, o Aseprite ainda pode pedir autorização de arquivo. Depois de conferir que o caminho exibido é o da extensão instalada (`aseprite-mcp-bridge.lua`), marque **Give full trust to this script** e confirme **Give Script Full Access** para não repetir a confirmação a cada saída. Não conceda essa confiança a outro script ou a uma cópia cuja origem você não verificou.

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
- **Permissão no Aseprite:** na primeira vez, o editor pergunta se o script pode iniciar o daemon e ler o arquivo do token. Confira o caminho do script e marque **Give full trust to this script**.
- **Trocar o token:** `npm run setup:token -- --rotate`. O novo valor vale para as próximas conexões; reinicie o Aseprite e o cliente MCP.
- **Token próprio (opcional):** `ASEPRITE_BRIDGE_TOKEN`, com 16 a 128 caracteres de `[A-Za-z0-9._~-]`, substitui o arquivo. Ele precisa ter o mesmo valor para o Aseprite e para o cliente MCP. Gere um com:
  ```bash
  node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
  ```
- **Limite:** o token separa usuários, páginas e programas alheios. Um programa que já roda com a sua conta pode ler os seus arquivos, inclusive este.

#### Atualizar de uma versão sem autenticação

1. Instale a extensão nova no Aseprite (ou rode `install.ps1` de novo).
2. Feche o Aseprite e o cliente MCP e encerre o processo `node` do daemon antigo; reiniciar o computador também serve.
3. Abra o Aseprite e aceite a leitura do token.

Se uma das partes ainda for antiga, a conexão é recusada, e `aseprite_status` e a janela da extensão dizem qual delas atualizar. Desta versão em diante, o servidor MCP troca sozinho um daemon de outro código: pede o lugar dele, espera os comandos em andamento e inicia o seu.

### 3. Modo somente leitura e toolsets

- `ASEPRITE_COMMAND_TIMEOUT` (padrão `8000`, em milissegundos) é o tempo de um comando pequeno. Os que preenchem, exportam ou alteram muitos pixels ganham mais tempo a partir dele.
- `ASEPRITE_PAINTING_INTERVAL` (padrão `16`, em milissegundos) é o tempo entre um pixel e o seguinte quando o MCP pinta. `0` pinta tudo de uma vez. Veja [Pintura que aparece aos poucos](#pintura-que-aparece-aos-poucos).
- `ASEPRITE_READ_ONLY=1` não registra ferramentas que alteram o sprite ou gravam arquivos. Inspeção, análise, abertura de documento e escolha de camada e frame permanecem disponíveis. O daemon também recusa os comandos que alteram ou gravam.
- `ASEPRITE_TOOLSETS` escolhe as ferramentas que o cliente recebe. Sem ela, vale `standard`. Veja [Conjuntos de ferramentas](#conjuntos-de-ferramentas).
- `ASEPRITE_MCP_WORK_DIR` muda a pasta do trabalho em andamento, que é `~/.aseprite-mcp/work`. Vazia, nada é guardado em disco. A pasta tem imagens do sprite, só o seu usuário a lê, e o que fica 30 dias sem uso é apagado. Nenhuma ferramenta grava nela nem em `~/.aseprite-mcp`, mesmo dentro de uma pasta liberada. Se algo não puder ser guardado, `get_live_painting_status` e `get_animation_workflow` dizem em `notKept`.

Exemplo enxuto para um agente revisor:

```powershell
.\start.ps1 -ReadOnly -Toolsets visual,palette,animation,pixel-art,review
```

#### Conjuntos de ferramentas

A lista de ferramentas ocupa espaço em toda conversa, e alguns clientes têm um limite para ela. Por isso o padrão é um conjunto menor:

| `ASEPRITE_TOOLSETS` | O que o cliente recebe | Tamanho |
|---|---|---|
| ausente ou `standard` | 51 ferramentas para desenhar, animar, conferir, salvar e exportar | cerca de 40 mil caracteres |
| `standard,tiles,slices` | as 51 e os conjuntos de tiles e slices completos | conforme a soma |
| `standard,frames,cels,animation` | as 51 e tudo de animação, inclusive ações direcionais, intermediários e revisão | conforme a soma |
| `standard,editing` | as 51 e a pintura ao vivo por etapas | conforme a soma |
| `all` | 148, sem biblioteca e perfil configurados | cerca de 167 mil caracteres |
| `all`, com biblioteca e perfil | as 162 | cerca de 196 mil caracteres |

- Os conjuntos são `standard`, `visual`, `editing`, `files`, `shapes`, `layers`, `frames`, `palette`, `cels`, `slices`, `selection`, `tiles`, `animation`, `pixel-art`, `review` e `library`, em qualquer combinação. `aseprite_status` e `get_operation` vêm sempre.
- Com `ASEPRITE_LIBRARY_ROOT` ou `ASEPRITE_PROJECT_PROFILE` configurado, `standard` traz também as ferramentas mais usadas da biblioteca e do perfil. Com os dois são mais nove, e a lista vai a cerca de 57 mil caracteres. A lista de peças e a manutenção vêm com `library`.
- Sem `standard`, só os conjuntos pedidos, completos.
- A lista padrão mostra menos detalhes de cada parâmetro. As ferramentas são as mesmas, e o servidor confere tudo.
- As instruções que o agente recebe só citam as ferramentas que ele tem. Se ele pedir uma desligada, a resposta diz qual conjunto ligar.

**Quem vem de uma versão anterior:** o padrão era `all`. Nenhuma ferramenta foi retirada. Se você usa tiles, slices, pintura ao vivo por etapas, ações direcionais, `create_pixel_art_tween`, `create_smear_frame`, `get_onion_skin`, `move_layer`, `move_frame`, o workflow de revisão ou a exportação para engines, ponha `ASEPRITE_TOOLSETS=all` na configuração do cliente, ou some o conjunto a `standard`. De ferramentas parecidas, o conjunto padrão traz a preferida: `export_animation` no lugar de `export_sprite_sheet`, `set_frame_durations` no de `set_frame_duration`, `list_layer_tree` no de `list_layers`, `render_animation_preview` no de `get_filmstrip` e `save_sprite_as` no de `save_project`.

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
- `types` tem os nomes do campo `type` da biblioteca. Um tipo sem `directions` usa a ação como nome da tag, e sem `actions` aceita qualquer animação. `frames` no tipo é o total do sprite, como os estados de uma construção.
- Uma ação pode ter as próprias `directions`. Com `[]`, ela é igual vista de todo lado, e a tag tem só o nome dela.
- Um tipo com `tiles` tem um tile em cada frame: cada um é comparado com ele mesmo e com todos os outros, lado a lado e um sobre o outro. Dois tiles se encaixam quando a emenda entre eles é parecida com o que há dentro deles, ou quando a borda de um é como a que o outro encontra ali ao se repetir. Um detalhe de menos de quatro pixels cortado na borda pode passar. O tile tem pelo menos 8 pixels de lado, e abaixo de 32 a textura ainda engana às vezes. Borda quase toda vazia, como a de um losango, não é avaliada, e a resposta diz isso.
- `noPartialAlpha` vale para o projeto, e um tipo pode dizer o contrário, como o de efeitos.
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

### Antigravity

O arquivo é `~/.gemini/config/mcp_config.json`; no Windows, `%USERPROFILE%\.gemini\config\mcp_config.json`. Para abrir o que o programa usa, na IDE: **… > MCP Servers > Manage MCP Servers > View raw config**, no painel do agente. No aplicativo: **Plugins > Installed > Copy Config File Path**. A referência é a [documentação do Antigravity](https://antigravity.google/docs/mcp/).

```json
{
  "mcpServers": {
    "aseprite": {
      "command": "node",
      "args": ["C:/caminho/para/MCP-Aseprite/dist/index.js"],
      "env": {
        "ASEPRITE_ALLOWED_PATHS": "C:/Projetos/PixelArt",
        "ASEPRITE_PROJECT_ROOT": "C:/Projetos/PixelArt",
        "ASEPRITE_TOOLSETS": "standard,files"
      }
    }
  }
}
```

- No Linux e no macOS, os caminhos são como `/home/voce/MCP-Aseprite/dist/index.js`. O `~` não vale dentro do arquivo. No Windows, use `/` ou `\\`.
- Se já houver outros servidores no arquivo, acrescente só a parte `"aseprite"` dentro de `mcpServers`.
- A pasta de `ASEPRITE_ALLOWED_PATHS` precisa existir.
- `files` acrescenta a exportação para engines. Há relatos de um limite de cem ferramentas por servidor: some só os [conjuntos](#conjuntos-de-ferramentas) de que precisa, e não `all`.
- O Antigravity pede aprovação a cada ferramenta nova, até você liberar o servidor nas permissões dele.

### Skill de projeto para Gemini/Antigravity

O repositório inclui a skill `aseprite` em `.agents/skills/aseprite/SKILL.md`. O Antigravity descobre automaticamente skills de workspace versionadas quando o projeto é aberto pela raiz, permitindo que todas as pessoas que clonarem o repositório usem o mesmo fluxo seguro de criação, revisão e salvamento. Para usá-la nos seus outros projetos, copie a pasta `.agents/skills/aseprite` para `~/.gemini/config/skills/`.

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

# Revisão sem mutações, expondo apenas conjuntos necessários
.\start.ps1 -ManualBridgeServer -ReadOnly -Toolsets visual,palette,animation,pixel-art,review
```

> [!TIP]
> **Segurança de Segredos no Terminal:** Evite passar `-BridgeToken` como argumento de linha de comando para não gravar segredos no histórico do shell (`Get-History`, `.bash_history`) ou na listagem de processos do sistema. Prefira sempre definir a variável de ambiente `$env:ASEPRITE_BRIDGE_TOKEN` na sessão do terminal ou nas variáveis de ambiente de usuário antes de executar o script.

---

## Resumo das Ferramentas MCP

O conjunto completo contém **162 ferramentas únicas**. O cliente recebe 51 delas, a não ser que você peça mais em [`ASEPRITE_TOOLSETS`](#conjuntos-de-ferramentas).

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
- `get_operation`: diz o que aconteceu com uma alteração que respondeu `OPERATION_UNKNOWN`, isto é, que foi enviada e ficou sem resposta porque o Aseprite estava ocupado ou a conexão caiu. O MCP pergunta sozinho por 20 segundos antes disso, e o Aseprite nunca aplica a mesma alteração duas vezes.
- `get_sprite_info`: Estrutura hierárquica de camadas, frames, opacidades e blend modes.
- `inspect_sprite`: a imagem em PNG e os pixels da camada ativa, em faixas. Num sprite grande, os pixels ficam de fora, e `get_pixel_grid` traz os de uma região.
- `get_canvas`: Renderiza o canvas completo, uma parte dele (`region`) ou uma camada isolada como PNG. Uma imagem que passaria de 4 milhões de pixels ou 5 MB volta menor, com aviso da escala usada.
- `get_pixel_grid`: os pixels exatos de um cel ou de uma parte dele, em faixas. `format` aceita também `hex`, `rgba`, `indexed` e `compact`, uma matriz com um valor por pixel.
- `get_changes_since`: o que mudou desde uma revisão. Quando foi só um cel, traz os pixels da parte alterada.
- `get_pixel_grid_preview`: Visualização ampliada com réguas de coordenadas e grade de pixels.

### Edição de Pixels e Formas
- `set_pixels`: vários pixels num passo só de desfazer, um por um (`pixels`) ou em faixas (`rows`).
- `set_pixel`: Aplicação de pixel único.
- `erase_pixels`: apaga pixels, também um por um ou em faixas.
- `draw_line`, `draw_rectangle`, `draw_ellipse`: linhas, retângulos e elipses. A elipse enche exatamente a caixa pedida, com contorno fechado de um pixel.
- `flood_fill`, `replace_color`: balde e troca de cor. `tolerance` é a maior diferença aceita em cada canal, de 0 a 255, e transparente só combina com transparente.
- Com `withinSelection: true`, essas cinco pintam só dentro da seleção do Aseprite, e são recusadas quando não há seleção.
- `undo`, `redo`: desfaz e refaz só o que esta conversa fez, um passo por ferramenta (`steps` para vários). Se um dos passos for seu ou de outra conversa, nada é desfeito, a não ser que você peça (`includeOthers`).

#### Pixels em faixas

```json
{ "rows": { "#2F8F83": "3:4-9,12 5-7:4", "#1B1B2F": "2:4-9" } }
```

Para cada cor, `linha:colunas`. O exemplo pinta com a primeira cor as colunas 4 a 9 e 12 da linha 3 e a coluna 4 das linhas 5 a 7. Cada pixel continua explícito, e o texto fica perto de um décimo do de uma lista de pontos. O que `inspect_sprite` e `get_pixel_grid` respondem em `rows` pode ser enviado de volta. Num desenho muito picado, eles respondem com `legend` e `grid`, uma letra por pixel, quando isso é mais curto.

### Camadas, grupos e composição

- Básico: `list_layers`, `create_layer`, `rename_layer`, `delete_layer`, `select_layer`, `set_layer_visibility`, `set_layer_opacity`, `move_layer`, `create_group`.
- Hierarquia: `list_layer_tree`, `move_layer_to_group`, `ungroup_layer`.
- Composição: `set_layer_blend_mode`, `merge_down_layer`, `flatten_layers`.

### Frames, tags e inspeção de animação

- Frames/tags: `list_frames`, `select_frame`, `create_frame`, `duplicate_frame`, `move_frame`, `delete_frame`, `set_frame_duration`, `set_frame_durations`, `create_tag`, `list_tags`, `update_tag`, `delete_tag`.
- `update_tag` também guarda na tag os eventos dela, como o quadro do disparo. Eles ficam no `.aseprite`, sem ocupar o campo de dados que a pessoa usa, aparecem em `inspect_animation` e `list_tags` e vão sozinhos nas exportações e na biblioteca. As ferramentas de direção já gravam os eventos da ação. Quando um quadro entra, sai ou muda de lugar pelo servidor, os eventos e as posições das âncoras escritas nos dados das slices vão junto. `mirror_directional_animation` põe do outro lado também a âncora que só tem pivô, e avisa quando uma foi movida à mão, porque um script não consegue mudar essas posições. Um quadro posto à mão no editor desloca só os eventos, contados do começo da tag.
- Revisão: `get_onion_skin`, `get_filmstrip`, `compare_frames`, `inspect_animation`, `render_animation_preview`.
- `inspect_animation` combina frames, durações, tags, repetição, ordem efetiva de playback, camadas e cobertura de cels em uma resposta estruturada. Com uma tag ou uma faixa, traz só os cels desses frames. Acima de 64 frames, responde em resumo.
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

- `lint_pixel_art`: encontra pixels soltos, falha no contorno, banding, pillow shading, cores quase iguais ou fora de uma paleta (`palette`), borda meio transparente e emenda de tile (`asTile`, e `besideFrames` para as variações que podem ficar ao lado). Devolve recortes ampliados do que cada aviso aponta. `warning` pede uma olhada, `info` é só observação, e `notEvaluated` diz o que não foi avaliado. Nada é corrigido sozinho. Ele não julga encontro de partes, luz, volume nem anatomia.
- `review_artwork`: revisão da arte pronta, um aspecto de cada vez: encontro das partes, luz, volume, anatomia, proporção e coerência. Cada um vem com a imagem própria (recorte de perto, desenho sem cor, só a silhueta, espelhado), o que foi medido, o que o agente disse que faria ali e uma pergunta. A de proporção olha o desenho inteiro e lembra o que foi corrigido desde a última revisão, porque uma parte pode estar certa sozinha e errada no conjunto. O agente chama de novo com uma resposta para cada ponto: certo, corrigir, de propósito ou limite, que é o que ele tentou e não melhorou, ou que você pediu para manter. O que mais ele acha fraco entra como `weak-1`, `weak-2`. Junto vêm o desenho em tamanho real, sobre três fundos e em silhueta, e o trecho que foi pintado, de perto. Quem aprova lê o que ele ainda corrigiria, o que ele disse para corrigir e depois chamou de certo sem mudar o desenho, e as dúvidas medidas que ele deixou como estão.
  - O servidor mede e põe em dúvida (`doubt`) três coisas: partes que só se encontram por contorno ou por um vão, luz declarada em `lights` que não muda nada à volta, e parte grande sem sombra ou iluminada do lado contrário. Força da luz, anatomia, desenho das sombras e coerência não são medidas: ficam para o olhar do agente e o seu.
  - Enquanto há algo para corrigir, `request_human_approval` e `library_request_decision` são recusados, e o agente continua refinando. Também são recusados quando ele corrige e não olha de novo, quando diz que está certo o que tinha mandado corrigir sem mudar o desenho, e quando a última revisão de fora deixou algo em aberto, ou se perdeu, e nenhuma outra completa olhou o desenho novo.
  - Com uma biblioteca, o servidor também reconhece os lugares que você já criticou numa versão anterior do mesmo desenho, e os mostra ao agente. Se algo fica ali como limite, de propósito ou em discordância, dito pelo agente ou achado pelo revisor, o pedido espera: nenhum dos dois decide sozinho que aquilo é aceitável. O agente continua, ou pede com `asIs`, e você lê a sua crítica e o que ficou. Vale enquanto os pixels daquele lugar forem os mesmos: responder de novo, ou mudar outro canto, não apaga o que foi dito. "Mesmo desenho" quer dizer o mesmo tamanho e pelo menos metade dos pixels pintados iguais. Uma crítica que marca mais de um quarto do desenho não é um lugar, e uma correção que você aprovou encerra o dela. Um aprendizado gravado sem região não tem lugar, e uma arte que anda na tela, mesmo um pixel, pode deixar de ser reconhecida. Se ninguém escreve que algo continua errado ali, o servidor não descobre.
  - Há três saídas: responder que é um limite, dizendo o que foi tentado ou por que fica; cinco desenhos do mesmo quadro com algo por corrigir desde a sua última resposta; ou `asIs`, com o motivo, por exemplo quando você pediu para ver como está. Nas três, você lê o que ficou. O servidor não confere se você pediu: o motivo aparece como palavra da IA.
  - A revisão vale para os pixels olhados e é a opinião do agente. Nunca aprova. O que ele diz que ainda falta corrigir aparece na janela em que você decide, e a janela da biblioteca diz também quando a revisão não foi feita.
- `prepare_art_review` e `record_art_review`: o olhar de quem não desenhou, que pode ser outro agente com contexto novo ou uma pessoa. A primeira cria uma pasta só com imagens (tamanho real, ampliada, silhueta, vários fundos e de perto cada parte indicada, cada trecho pintado e cada lugar que você já criticou, sem dizer isso ao revisor) e com perguntas que servem a qualquer desenho. O que o agente acha fraco fica lacrado à parte. A segunda registra as etapas, cada uma uma vez e nesta ordem:
  1. `first_look`: só pelas imagens. Todas têm de ser abertas, e cada crítica diz a imagem, a região e o que se vê. Anatomia, proporção, postura, sobreposição, leitura e coerência são respondidas também quando estão boas.
  2. `asked`: o que você pediu, item por item, com o que as imagens mostram.
  3. `compare`: se voltou algum problema dos aprendizados da biblioteca, e se o revisor já tinha achado cada defeito que o agente viu. O que ele perdeu e pesa no desenho faz a revisão não valer. Um ponto pequeno só é contado a você, a não ser que quem desenhou diga que pesa. A causa fica escrita, e com a biblioteca a pergunta que faltou passa a ser feita nas próximas.
  4. `answer`: o agente responde cada achado: corrigir, limite ou discorda, com o motivo.
  - Para o revisor, um defeito que o agente viu pode não ser defeito. Isso fica em aberto até o agente aceitar ou dizer que pesa. Se pesa, a revisão não vale.
  - Com uma biblioteca, a pasta só é criada depois de uma consulta aos aprendizados deste desenho, para a reincidência não ser pulada em silêncio.
  - O servidor garante a ordem, que as imagens foram abertas e que cada crítica aponta um lugar. Uma etapa mudada depois da seguinte é descoberta, e a revisão deixa de contar. Quem reescrever todos os arquivos, ou a última etapa, não é descoberto. Não tem como saber quem é o revisor, o que ele já sabia, nem se olhou bem: isso é relato, e aparece como relato para quem aprova. Um revisor que não acha nada também pode estar errado.
  - Com `"outsideReview": "required"` em `library.json`, uma versão só vai para a sua decisão depois de uma revisão dessas que valha, ou com `asIs`, e a janela diz o que faltou. O padrão, `"told"`, só conta a você se houve ou não.
- `analyze_palette`, `find_perceptual_palette_color`, `generate_palette_ramp`, `apply_ordered_dither`. A rampa sempre contém a cor pedida e aceita uma paleta fechada em `palette`. O pontilhado fica na silhueta, ou só sobre uma cor, conforme `over`.
- `create_review_checkpoint`, `list_review_checkpoints`, `compare_review_checkpoint`, `delete_review_checkpoint`.
- `add_lint_waiver`, `list_lint_waivers`, `delete_lint_waiver`. Checkpoints e waivers pertencem ao sprite ativo.

### Perfil do projeto

- `check_project_profile`, só com [`ASEPRITE_PROJECT_PROFILE`](#6-perfil-do-projeto-aseprite_project_profile): compara o sprite ativo com o perfil e diz cada diferença com os quadros e os primeiros pixels. Com `showRules`, só devolve as regras, para ler antes de desenhar. `export_engine_assets` usa os nomes de direção do perfil no atlas e avisa de âncora ou evento que não está nele.

### Biblioteca de arte

Só com [`ASEPRITE_LIBRARY_ROOT`](#5-biblioteca-de-arte-aseprite_library_root).

- `library_query`: para consultar antes de desenhar. Mostra primeiro a arte aprovada mais próxima do que será feito, numa folha numerada, e por que versões anteriores foram recusadas. Quando há menos de três peças próximas, vêm até duas aprovadas de outro tipo, marcadas: um robô aprovado mostra a uma árvore como você gosta de luz, contorno, valores e detalhe, e nunca a forma dela. Uma das peças listadas em `models`, em `library.json`, tem sempre um lugar no fim dessa folha: o décimo ícone ainda vê a unidade que deu a linguagem a todos. Peças da mesma família, como os ícones de estado, se acham pelo mesmo `group`, e a aprovada por último vem primeiro. Imagens de fora só vêm com `includeExternal`, depois das aprovadas e sempre separadas. Com `alwaysConsult` em `library.json`, as que você listar vêm antes das outras de fora em qualquer desenho, e `library_submit` avisa quando alguma não foi citada. Sem ele, a resposta diz quantas há e com que `tags` procurar, e o guia do agente manda ver de 2 a 5 antes de desenhar e criar algo original.
- `library_add_reference`: arquiva uma imagem de fora com origem e licença. Ela entra como licença não confirmada, só para consulta, e nunca vira arte aprovada. Só uma pessoa confirma a licença, na ficha.
- `library_submit`: congela o sprite ativo como versão nova, que espera a decisão de uma pessoa. As âncoras do sprite e os eventos de `events` vão junto e aparecem na janela da decisão. Guarda separado o que o servidor mediu e o que o agente opina. Não aprova nada.
- `library_propose_standard`: arquiva uma regra ou preferência, com a fonte e, se der, um limite que o servidor confere. Só vale depois que uma pessoa confirma. A consulta mostra as regras em vigor e, separado, o que a arte aprovada tem em comum, que nunca vira regra sozinho.
- `library_record_feedback`: guarda o que uma pessoa disse, com as palavras dela, e mostra na consulta antes do próximo desenho. Separa o que é sobre a maneira de pintar (`method`) do que é sobre a arte pronta (`art`) e do estilo de referências de que ela gosta (`style`, com `referenceTags`), porque gostar do processo ou de um estilo não aprova nenhuma imagem. É um relato do agente, e sozinho não muda o estado de nenhuma peça. Só `verdict`, sobre uma versão ou uma correção, decide:
  - `approved` só vale com `"chatApprovals": true` em `library.json`, para quem aprova por uma conversa e não vê a janela do Aseprite. O agente registra as palavras, a hora e o lugar da mensagem, e o servidor recusa palavras ditas antes de a pessoa ver aquela arte. Desligado, que é o padrão, o relato aparece e a versão continua esperando o clique.
  - `refused` e `changes` valem sempre, também depois de uma aprovação, clicada ou relatada. Um relato nunca desfaz uma recusa clicada, e o que a pessoa disse antes de recusar uma arte não aprova a mesma arte reenviada. Elogio e escolha entre versões são `better`, que não aprova.
  - Com `chatApprovals`, `library_submit` diz antes o que ainda falta para mostrar à pessoa, e a resposta à aprovação repete o que ficou em aberto, porque numa conversa nenhuma janela mostra isso.
  - Toda resposta diz que foi um relato, e não um clique. O servidor não tem como conferir a mensagem: quem quiser conferir usa o lugar anotado. Ele avisa quando a mesma mensagem já aprovou outra peça.
  - Uma versão recusada depois de entregue continua na pasta do projeto até alguém tirar. `library_verify` aponta.
  - **Limite:** se a ficha de um "não" for apagada ou estragada à mão, a aprovação de antes volta. A estragada aparece em `library_verify`; a apagada, só como índice velho. Quando é a decisão sobre a versão mais nova que não dá para ler, a anterior não volta sozinha.
- `library_record_lesson`: guarda o que o agente aprendeu com uma arte criticada: a imagem, a região do problema, o diagnóstico, um princípio que serve a outros desenhos e uma pergunta para conferir. Parte sempre das palavras da pessoa, já registradas com `library_record_feedback`, e fica separada delas.
  - `library_query` traz os aprendizados antes de desenhar, pelo assunto e por `traits`, que é o que o desenho tem, como `joint` ou `dark-background`. Assim, o problema de uma garra aparece também para uma perna ou um guindaste. Vêm no máximo quatro, com antes e depois lado a lado, e os outros são só contados. Com `"lessonPictures": "asked"`, vêm só as palavras, e as imagens ficam para o modo `detail`, para que um desenho recusado não puxe o próximo.
  - Durante a pintura, cada um vira uma pergunta, uma vez por sprite. Com ou sem biblioteca, o servidor também pergunta como uma parte corrigida ficou no desenho inteiro. Em `review_artwork`, vira um ponto a responder. Nada disso bloqueia nem dita forma.
- `library_record_correction`: guarda a arte corrigida ao lado da criticada. Ela espera a pessoa, e só vira bom exemplo quando ela aprova. Se a imagem mudar depois, a aprovação não vale mais.
  - O clique em **Aprovar como exemplo** aprova só o exemplo, nunca a peça de onde ele veio.
  - Uma aprovação dada numa conversa segue a regra de `verdict` em `library_record_feedback`. A consulta mostra a frase ao lado.
  - A imagem de uma correção pode ser a que mostra o problema seguinte. A consulta liga os dois.
  - Uma recusa ou um pedido de mudança (`changes`) dito depois vale sobre qualquer aprovação, clicada ou relatada. Elogio não a desfaz: só uma aprovação nova.
- `library_request_decision`: abre no Aseprite a fila do que espera uma pessoa, uma entidade depois da outra. Mostra a versão nova em movimento, a que está em vigor ao lado, o que o programa mediu e, separado, o que o agente opina. Recusar e pedir mudanças exigem motivo e comentário, que aparecem na próxima consulta. A aprovada vai para o lugar oficial e substitui a anterior, que fica no histórico. Regras propostas são confirmadas na mesma janela.
- `library_expect`, `library_take_next` e `library_progress`: para uma lista longa de peças. A primeira arquiva o que o projeto precisa, a segunda entrega a próxima peça e marca quem pegou, e a terceira conta quantas são esperadas, em andamento, submetidas, devolvidas, aprovadas ou deixadas de lado. O estado sai dos arquivos: depois de uma queda, o mesmo `worker` recebe de volta a peça que tinha na mão, e dois agentes nunca recebem a mesma. Peça parada há mais de 24 horas volta para a fila.
- `library_verify` compara cada arquivo com a ficha e não muda nada. `library_repair` refaz o índice e as cópias oficiais que faltam, e nunca escreve por cima de cópia editada por alguém.

### Workflow de animação e edição atômica

- `batch_animation_edits` valida antecipadamente uma lista fechada de operações de pixels, posição/opacidade de cel e duração; uma execução efetiva forma uma única transação de Undo e respeita limites de payload, operações, frames e pixels.
- O workflow decide pelo que o servidor mede na arte: o plano tem a mesma quantidade de frames da animação, cada pose-chave tem um frame só dela, e a prévia e `analyze_animation_temporal` são da revisão atual. Os campos descritivos do plano são opcionais.
- Análise da referência, revisão das poses, autoavaliação e QA de outro agente são opiniões. Elas aparecem em `opinions`, podem deixar um ponto em aberto e nunca aprovam nada. Dizer depois que está tudo certo, com a arte igual, não fecha o ponto.
- `analyze_animation_temporal` compara cada frame com os outros: tamanho e silhueta, pulo, peça que some ou muda de cor por um ou dois frames, furo, contorno perdido, quadro misturado, pixel solto, pé que desliza (com `locomotion`), emenda do loop e tempo. Devolve o frame com problema recortado entre os vizinhos, com hash da seleção e da revisão analisada. Sombra no chão e objeto solto ao lado do corpo são julgados à parte. Uma peça que muda pouco de tamanho, ou que outras cobrem, pode passar. Animação grande é analisada em outra thread.
- Aviso da análise, achado crítico ou alto, categoria em atenção e QA com ressalva ficam em `openPoints` e impedem a conclusão. Um ponto se fecha quando a arte muda e a medida passa, ou quando a pessoa aprova a arte com ele escrito na janela. Qualquer mutação invalida a prévia, a análise e o aceite.
- `create_pixel_art_tween` gera intermediários entre duas poses-chave deslizando formas de uma só cor, sem misturar nem suavizar pixels. Serve para uma peça rígida, que pode ser indicada em `region`. Num corpo que dobra, abre buracos, e `newHoles` diz quantos.
- `create_smear_frame` insere um único frame de smear nítido entre keyframes normais, com a peça no meio do caminho e um rastro das cores dela, sem o contorno. `region` escolhe a peça, como a lâmina de uma espada.
- `request_human_approval` abre uma janela no Aseprite com a arte ampliada e em movimento, uma direção ao lado da outra, e os botões `Aprovar`, `Pedir mudanças`, `Recusar` e `Decidir depois`. Só o clique da pessoa decide: nenhuma ferramenta tem um parâmetro para isso, e fechar no X é decidir depois. O que o agente escreveu aparece separado, como texto da IA.
- O recibo vale para os pixels, as durações e a ordem que estavam na tela. Mudar um pixel invalida; prévia, salvamento e troca de aba não. `export_animation` com `final: true` confere isso de novo antes de gravar. `list_human_approvals` mostra o que foi decidido e o que ainda espera, também depois de reiniciar o servidor ou o Aseprite.

### Ações direcionais

- `plan_directional_animation` compõe o plano para caminhada, corrida, idle, ataque corpo a corpo/à distância, hit, morte, dash, cast e interação em 4 ou 8 direções. Ele produz nomes de tags, timing, poses, eventos de engine e critérios de QA com base em frames, FPS, passada e estilo; hit aceita opcionalmente força máxima de recoil e tipo de dano.
- `create_directional_animation_timeline` duplica uma pose-base para criar os slots editáveis de cada direção e suas tags. Os slots não são declarados como arte final: o agente deve desenhar as poses indicadas antes da revisão.
- `generate_directional_animation_from_key_poses` cria automaticamente todos os frames finais para cada direção a partir de duas ou mais poses-chave já desenhadas para aquela direção. Ele preserva pixels nítidos com interpolação de clusters 4-conectados da mesma cor, registra quais intermediários foram produzidos e pede inspeção visual antes do export.
- `analyze_directional_animation` verifica tags, timing, frames repetidos, bounds, jitter, paleta, loop, pontos exatos de contato para detectar foot sliding, contatos contra uma linha de chão, amplitude vertical e trilhas explícitas das duas mãos para confirmar balanço alternado. Na corrida, `walkReference` verifica que FPS e passada superam os da caminhada, e `walkContactFrameCount` comprova contato com o chão mais curto. Com `pxPerFrame`, também confere se o pé de apoio desliza nas vistas E e W. De cada direção vêm os achados mais fortes, e `analyze_animation_temporal` traz todos os de uma tag.
- `assess_directional_mirroring` exige uma decisão explícita para espada em uma mão, texto, cicatrizes, iluminação ou equipamento assimétrico. `mirror_directional_animation` só espelha depois dessa aprovação e cria um novo tag sem sobrescrever o original.
- Os eventos retornados pelo plano (`impact`/`shot`, `final_pose`, `dash_*`, `cast_*` e `interaction_contact`) incluem os frames por direção e ficam guardados nas tags que as ferramentas criam.
- Interações exigem `targetHeightPx`, `targetOffsetX` e `targetOffsetY`, evitando templates cegos para objetos em alturas ou posições diferentes.

> Fluxo curto: `plan_directional_animation` → key poses/timeline → preview + análise → decisão explícita antes do espelhamento.

### Modo pintura ao vivo

- `start_live_painting` inicia um processo observável e devolve o PNG inicial. Ele aceita as etapas `sketch`, `blocks`, `silhouette`, `line`, `base_colors`, `shadows`, `details` e `polish`, além de velocidade e modo comentário.
- Para cada etapa, o agente deve chamar `begin_live_painting_stage`, pintar nela com quantas intervenções forem precisas e chamar `complete_live_painting_stage`. Uma etapa já feita pode ser aberta de novo para correção. A conclusão retorna o PNG atualizado, de modo que a construção fica visível no canvas e registrada no log.
- `pause_live_painting`, `continue_live_painting`, `cancel_live_painting`, `set_live_painting_speed` e `undo_live_painting_stage` fornecem os controles do processo. Enquanto ativo, o MCP bloqueia edições fora da etapa aberta; `undo_live_painting_stage` volta o sprite exatamente ao ponto em que a etapa começou, e se recusa se você mexeu nele depois. Cancelar não apaga silenciosamente a arte já feita.
- `get_live_painting_status`, `list_live_painting_snapshots`, `get_live_painting_snapshot` e `render_live_painting_replay` permitem acompanhar e revisar o log visual. São guardados o primeiro snapshot e os últimos, até 16 e 64 MiB por processo.
- O trabalho em andamento (pintura ao vivo, workflow de animação, referências, checkpoints e waivers) pertence a cada sprite. Ele espera enquanto outra aba está ativa, continua com `select_document` e sobrevive ao reinício do servidor e do Aseprite. Quando o arquivo é reaberto, a pintura volta pausada e `continue_live_painting` diz se o sprite ainda é o do último snapshot; prévias e revisões da animação precisam ser refeitas.
- A velocidade é o ritmo com que os pixels aparecem no Aseprite: `normal` é o de `ASEPRITE_PAINTING_INTERVAL`, `slow` leva o triplo do tempo e `fast` um quarto. Com `commentaryMode: true`, cada etapa exige uma explicação curta do agente.

### Pintura em etapas pequenas

O agente não pinta uma arte inteira de uma vez. Antes de cada intervenção ele precisa olhar o sprite, e a regra é cumprida pela extensão no Aseprite, não pela boa vontade do modelo.

1. `observe_painting` mostra o sprite como está, de perto a última parte alterada, e entrega uma autorização que vale para uma única intervenção.
2. `paint_intervention` pinta um conjunto pequeno de pixels com uma só intenção e devolve a imagem do resultado, sem autorização nova. As outras ferramentas de pintura também servem, com `authorization` e `intention`.
3. O próximo `observe_painting` exige o `resultId`, um número escrito só na imagem do resultado, embaixo do desenho, o que se vê nela (`evaluation`) e o que foi decidido (`decision`): seguir ou corrigir. Quando duas partes parecem não se encostar, ou na passada de sombras, a resposta traz também uma pergunta (`question`) sobre aquele lugar, uma vez para cada dúvida. `undo_intervention` desfaz a última.

- As imagens vêm sobre uma cor neutra que o desenho não usa, com a parte alterada ampliada até 16 vezes. Em `also`, `observe_painting` aceita `silhouette`, só a forma, e `difference`, o que mudou desde a última olhada. `get_canvas` tem o mesmo em `look`.
- A autorização vale para um sprite, uma camada, um frame e uma conversa, e acaba quando qualquer coisa muda no sprite. Várias intervenções enviadas juntas não passam: só uma pinta.
- `get_painting_log` lista cada intervenção: para que foi, a observação que a autorizou, o que mudou e como foi avaliada.
- Ferramentas que geram frames inteiros (`create_pixel_art_tween`, `create_smear_frame` e a geração por poses-chave) só mostram uma proposta em imagem, sem gravar. `batch_animation_edits` é recusada.
- Juntar, apagar ou copiar arte pede o motivo em `intention`. Copiar um cel para outra camada é pintar, e pede autorização: um carimbo em muitas camadas faria qualquer desenho sem ninguém olhar. Como a arte copiada já foi vista, a cópia não tem limite de tamanho, e levar uma peça para outra camada em N quadros custa N observações.
- Os limites valem também para o que é montado antes: um preenchimento dentro da seleção pode ter um pedaço por linha e mais 64 soltos, e uma intervenção coloca até 64 tiles, por menores que sejam.
- Numa camada escondida, `observe_painting` recusa, porque nenhuma imagem mostraria o resultado. Se nada do que foi pintado aparece na imagem, porque outra camada cobre ou a opacidade é zero, a resposta avisa.
- **O que não pede autorização**, porque não cria desenho novo: mover, ligar e copiar cels na mesma camada, criar, duplicar, espelhar, mover e apagar frames, mexer em camadas (ordem, opacidade, visibilidade, mistura, juntar, apagar), redimensionar a tela, trocar uma cor da paleta, desfazer e refazer, e abrir um arquivo. O que foi desfeito com `undo_intervention` e volta ao refazer precisa ser avaliado. Qualquer uma delas encerra a autorização anterior: a próxima pintura pede um novo olhar.
- **Ajustes:** o botão **Painting steps...** da janela da extensão muda os limites ou desliga a regra. Só você pode fazer isso. Os limites iniciais são 64 pixels por intervenção, 4096 por preenchimento e uma caixa de 576 pixels em volta de pixels soltos. Sem a extensão, a variável `ASEPRITE_PAINTING_STEPS` no ambiente do Aseprite aceita `off` ou os três números, como `64,4096,576`.

A regra garante que houve uma imagem nova entre uma intervenção e a seguinte, e que quem avaliou recebeu essa imagem e leu o número dela. Uma avaliação igual, palavra por palavra, a outra já dada é recusada. Nada disso prova que o modelo entendeu o desenho.

### Pintura que aparece aos poucos

Pixels, linhas, formas, preenchimentos e trocas de cor aparecem um a um no Aseprite, que continua respondendo. Uma pintura grande mostra vários pixels por vez, para terminar em cerca de seis segundos. No fim, tudo é um passo só do desfazer.

- **Pausar e parar:** os botões **Pause** e **Stop painting** ficam na janela da extensão. Parar retira o que já foi pintado, e `Ctrl+Z` no meio faz o mesmo.
- **Desenhar no meio:** o seu traço fica, e a pintura espera por ele. Nesse caso ela ocupa mais de um passo do desfazer, e o agente é avisado.
- **Salvar, exportar, fechar ou mudar o tamanho pelo menu:** a pintura termina na hora, antes do comando. O mesmo acontece se você passar para outra aba.
- **Uma pintura por vez:** até ela acabar, outras alterações do MCP respondem `PAINTING`. Leituras continuam.
- Com o histórico não linear ativado nas preferências do Aseprite, a pintura aparece de uma vez.

### Arquivos e exportação

- `find_reference_images`: localiza PNG, JPEG e WebP por nome somente em diretórios autorizados, com busca recursiva limitada.
- `load_reference_image`: retorna a imagem de referência, dimensões, formato, transparência, hash e análise de paleta sem trocar o sprite ativo.
- `new_sprite`, `open_sprite`, `save_sprite`, `save_sprite_as`, `save_project`, `export_png`, `resize_canvas`.
- `export_sprite_sheet`: exporta por tag ou intervalo explícito, filtra camadas e organiza frames horizontalmente, verticalmente ou em grade, respeitando direção da tag, escala, espaçamento e no-clobber.
- `export_animation`: exporta a ordem efetiva de uma tag ou intervalo como GIF, spritesheet, sequência PNG ou PNG único. A sequência PNG usa nomes determinísticos e remove arquivos novos já escritos se uma execução no-clobber falhar parcialmente. Com `final: true`, exige a aprovação da pessoa e, quando o workflow ativo é estrito ou com `strictWorkflowValidation: true`, a conclusão do workflow; o resultado traz a prévia, a análise e os pontos aceitos. Sem isso o arquivo é gravado normalmente e a resposta diz `delivery: "draft"`, como em `export_png`, `export_sprite_sheet` e `batch_export_sprites`.
- `export_engine_assets`: gera um spritesheet PNG, `SpriteFrames` do Godot 4 (`.tres`) e um atlas (`.engine.json`) com o recorte, a duração, as âncoras e os eventos de cada frame, e a ordem, a direção e a repetição de cada tag. Todas as posições estão em pixels da imagem, então um programa remonta tudo só com os dois arquivos. Quando todas as tags têm o mesmo tamanho, cada uma ocupa uma linha da folha; nos outros casos ela fica o mais quadrada possível. Uma folha leva até 1024 frames e 16384 pixels de lado, com 67 milhões ao todo, o que cobre 8 direções de até 64 frames, com uma âncora que muda em todos eles. Os arquivos citam uns aos outros só pelo nome. Os eventos das tags vão sozinhos, e `events` acrescenta outros. Um quadro que não está em nenhuma tag vai na folha com um aviso, ou fica de fora com `onlyTagged`. O `SpriteFrames` não guarda âncoras nem eventos, e a Unity importa o próprio `.aseprite`, não este JSON.
- Âncoras são slices com pivô, como o pé ou a ponta da arma. No Aseprite, uma pessoa arrasta a slice em cada frame. O agente escreve as posições no campo `data` da slice, como em `1:12,20 5:13,20 9:none` (frame, x e y na tela do sprite, ou `none` onde o ponto não aparece), e cada uma vale até a próxima. A direção vem do fim do nome da tag, como em `walk_NE`.
  - Com `trim`, as margens vazias de cada frame são cortadas, e a folha ocupa menos memória no jogo. No `SpriteFrames` nada muda, porque cada frame continua com o tamanho da tela. Quem lê o atlas soma `offset`, e as âncoras continuam contadas do canto da tela inteira. Entre as partes fica pelo menos um pixel vazio, para uma não aparecer na outra com zoom.
  - Uma slice dividida em nove, como a de um painel, vai em `regions`, com o lugar em cada frame e as quatro margens. Com `regions: ["botao", ...]`, vão as slices que você pedir, com ou sem as nove fatias. Uma dividida em nove que saia da tela, não tenha nome ou repita o de outra fica de fora com um aviso; se foi pedida, a exportação para e diz por quê.
  - Com `godotPieces`, cada peça de cada frame vai também num `.tres` próprio: `StyleBoxTexture` para nove fatias, que um painel ou botão estica sem mudar os cantos, e `AtlasTexture` para as outras. O nome é o da slice e, se o sprite tem mais de um frame, o da tag que só tem aquele, como em `menu.botao.hover.tres`, ou o número do frame no sprite.
  - Com `godotTileSet`, vai um `TileSet` com um tile por frame, para pintar mapas num `TileMapLayer`. As regras de terreno e de colisão continuam por conta do projeto.
  - O `.engine.json` tem `formatVersion: 3` com `trim` ou com regiões, e `2` nos outros casos, igual ao de antes.
  - O `.engine.json` diz se a arte é final (`humanApprovalId` de uma aprovação de todas as tags) ou rascunho.
- `batch_export_sprites`: processa até 256 arquivos `.ase`/`.aseprite` sob um diretório autorizado, exporta PNG, spritesheet ou, com `format: "engine"`, os mesmos três arquivos de `export_engine_assets` para cada um, também com `trim`, em escalas inteiras (por exemplo, 1x/2x/4x), aplica no-clobber e não mexe nos sprites abertos: cada arquivo é lido do disco e fechado em seguida. O resultado avisa quando um deles está aberto com alterações não salvas. Se o lote for interrompido, a mesma chamada continua de onde parou: só conta como pronto o arquivo que está no lugar, com o conteúdo que foi anotado e com a fonte sem mudança.
- APNG é rejeitado antes de qualquer comando ao bridge; nenhum PNG estático é apresentado falsamente como APNG. A decisão é intencional: a [documentação oficial de exportação](https://www.aseprite.org/docs/exporting/), a [CLI oficial](https://www.aseprite.org/docs/cli/) e o [registro atual de formatos do Aseprite](https://github.com/aseprite/aseprite/blob/main/src/app/file/file_formats_manager.cpp) não expõem um encoder APNG. Adicionar um encoder Node de terceiros ampliaria a superfície de dependências e manutenção sem suporte nativo verificável; a interface mantém `apng` apenas para retornar uma incompatibilidade explícita e estável.

Ferramentas destrutivas exigem `confirm: true`; gravações em caminho existente exigem `overwrite: true`. Mutações com `returnPreview: true` retornam a imagem como conteúdo MCP sem repetir o base64 no bloco textual.

---

## Testes e integração contínua

- Testes unitários, de contrato, integração e E2E executados pelo Vitest; a configuração falha se uma seleção de testes não encontrar casos.
- O editor simulado só existe nos testes e não entra no pacote compilado. Ele cobre o protocolo, recuperação incremental e as estruturas expostas pelas ferramentas.
- `test/real/` executa as ferramentas num Aseprite aberto, com o servidor, o daemon e a ponte de verdade: pintura, histórico, camadas, animação, arquivos, várias conversas ao mesmo tempo, sprites grandes e uma sessão de 2 mil operações, que falha se a memória continuar crescendo ou se as respostas ficarem mais lentas. Rode com `ASEPRITE_BIN=/caminho/do/aseprite npm run test:real`; no Linux sem tela, instale o Xvfb.
- `test/real/aseprite-api-smoke.lua` confere à parte as funções da API Lua que a ponte usa.
- O workflow de CI executa Node.js 18/20/22 em Linux, Windows e macOS. Outro job compila, em cada sistema, a versão do Aseprite fixada no workflow e roda nela os testes de `test/real/`.
- O job **Known vulnerabilities** falha quando um pacote que o usuário instala tem uma vulnerabilidade conhecida que ninguém avaliou. As avaliadas ficam em `scripts/check-audit.mjs`, com o motivo. Uma falha nova pode aparecer sem mudança no código, quando o aviso é publicado: atualize o pacote ou registre a avaliação. Para conferir antes, `npm run check:audit`.

---

## Solução de problemas

### O bridge permanece desconectado no Aseprite
1. Confirme que a extensão está instalada e que o diálogo exibiu `Connected`. Ela inicia o daemon local automaticamente ao abrir o Aseprite.
2. Verifique se a porta coincide (`ASEPRITE_PORT`, padrão `32123`).
3. Leia o estado na janela da extensão e em `aseprite_status`. `code` diz a causa e `message` o que fazer:
   - `ASEPRITE_NOT_CONNECTED`: o daemon está no ar e o Aseprite ainda não se conectou.
   - `ASEPRITE_NOT_ANSWERING`: há uma janela aberta no Aseprite esperando um clique, ou um comando demorado. Até lá, alterações respondem `EDITOR_WAITING`.
   - `DAEMON_STARTING`, `DAEMON_STOPPED` e `DAEMON_REPLACED`: passam sozinhos em alguns segundos.
   - `DAEMON_NOT_STARTED`: o daemon não ficou no ar. O motivo está em `.aseprite-mcp/daemon.log`, na pasta do usuário.
   - `PORT_IN_USE`: outro programa ocupa a porta.
   - `TOKEN_DIFFERS`, `EXTENSION_TOKEN_DIFFERS` e `TOKEN_UNAVAILABLE`: problema com o token de acesso.
   - `DAEMON_INCOMPATIBLE` e `EXTENSION_INCOMPATIBLE`: a outra parte é de uma versão que não conversa com esta.
   - `TOO_MANY_CLIENTS`: conversas demais abertas ao mesmo tempo.

   `parts` mostra a versão e o código do servidor, do daemon e da extensão, e `warnings` avisa quando eles diferem.
4. Se você definiu `ASEPRITE_BRIDGE_TOKEN`, confirme que o valor é o mesmo para o Aseprite e para o cliente MCP, ou remova a variável dos dois e reinicie-os.

### O MCP responde `USER_DRAWING`
Você está no meio de um traço ou movendo pixels no Aseprite. O MCP espera até três segundos por você e, se não der tempo, não altera nada, para que o traço e a alteração dele continuem sendo passos separados. Se houver pixels flutuando de uma seleção movida, aplique com `Enter`.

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
