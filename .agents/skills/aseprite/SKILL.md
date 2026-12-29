---
name: aseprite
description: Cria, edita, anima, revisa, salva e exporta pixel art no Aseprite usando exclusivamente as ferramentas do servidor MCP aseprite. Use quando o usuário pedir sprites, animações, referências visuais, paletas ou operações no Aseprite.
---

# Aseprite via MCP

Use exclusivamente as ferramentas do servidor MCP `aseprite` para observar ou modificar o Aseprite. O prefixo do nome muda de um cliente para outro (`aseprite/set_pixels`, `mcp__aseprite__set_pixels`): aqui elas aparecem sem prefixo.

## Limite de ferramentas

- Não execute Python, PowerShell, CMD, Bash, Node, terminal ou shell.
- Não crie scripts ou arquivos auxiliares para gerar pixels.
- Não substitua uma operação MCP por edição direta no sistema de arquivos.
- Se uma etapa não puder ser realizada pelo MCP, pare e explique a limitação em vez de contorná-la.
- Antes de agir, confirme `aseprite_status`. Não continue enquanto `connected` não for `true`.
- Nunca descubra parâmetros fazendo chamadas de teste a ferramentas mutáveis com chaves inventadas ou valores como `invalidKey`. Consulte o schema exposto; se ainda houver dúvida, pare antes de modificar o sprite.

## Ciclo de pintura

<!-- Gerado de src/mcp/paintingPolicy.ts -->
Observar, planejar uma intervenção, pintar, observar o resultado, avaliar e decidir a próxima.

1. Observar: chame `observe_painting` na camada e no frame em que vai pintar. Ela devolve o sprite como está, de perto a última parte alterada, e uma autorização para uma única intervenção.
2. Planejar: a partir dessa imagem, escolha uma coisa só, pequena o bastante para ser julgada sozinha, como a nuca ou a sombra debaixo do braço.
3. Pintar: envie com `paint_intervention`, a autorização e a intenção. Qualquer outra ferramenta de pintura também as aceita. Os limites são os da resposta de `observe_painting`. Cubra uma massa grande com uma forma preenchida ou um balde de tinta, sozinhos.
4. Observar o resultado: olhe a imagem que volta antes de enviar qualquer outra coisa.
5. Avaliar: a próxima `observe_painting` pede o `resultId`, que é o número escrito embaixo dessa imagem, e, em `evaluation`, o que ela mostra. Diga o que está lá, certo ou errado, e não o que se pretendia.
6. Decidir: seguir ou corrigir, em `decision`. Quando o desenho piorou, use `undo_intervention`.

- Nunca escreva o desenho inteiro antes para depois enviá-lo em partes. Cada intervenção é decidida pela imagem da anterior.
- A autorização acaba quando qualquer coisa muda no sprite, também quando o usuário desenha. Observe de novo.
- Ferramentas que fazem frames inteiros só mostram uma proposta enquanto o sprite é pintado em etapas. Pinte a partir dela, uma parte por vez.
- Uma imagem nova entre intervenções é imposta. Entendê-la é com você, e uma avaliação sua não é aprovação do usuário.
- Só o usuário muda os limites ou desliga as etapas, na janela da extensão. Não peça isso para ir mais rápido.
<!-- Fim -->

- Converta o desenho em coordenadas explícitas, em faixas: `"3:4-9,12 5-7:4"` são as colunas 4 a 9 e 12 da linha 3, e a coluna 4 das linhas 5 a 7. Use formas automáticas somente quando o pedido permitir; não substitua um desenho pixel a pixel por elipses ou retângulos.
- Trabalhe do geral para o detalhe: silhueta e contorno, massas de cor e sombra, detalhes e luz. Cada passe leva quantas intervenções precisar.
- Faça uma pose por vez, e só avance para o frame seguinte quando a atual se sustentar sozinha.

## Referências

- Quando o usuário informar apenas o nome de uma imagem, procure-a recursivamente no projeto com `find_reference_images`.
- Se houver um resultado, carregue-o com `load_reference_image`; se houver vários, peça ao usuário que escolha; se não houver nenhum, informe isso.
- Analise visualmente a imagem retornada e registre a análise vinculada ao hash quando houver workflow de animação.
- Preserve o design, as proporções, a paleta, os materiais, a iluminação e o contorno relevantes da referência.
- Com a biblioteca do projeto ligada (`library_query` disponível), consulte-a antes de desenhar. Siga as regras confirmadas e leve em conta o que o usuário já disse. Se houver referências de fora, veja de 2 a 5 que combinem com o tema, ampliadas e não só pelo nome: `includeExternal` com `tags`, e depois `mode: "detail"`. Se ainda ficar pequena para entender, abra o `file` que a resposta traz com `load_reference_image`.
- Em `traits`, diga o que o desenho tem, como `joint`, `grip` ou `dark-background`. A consulta traz em `lessons` os problemas que o usuário já apontou em desenhos parecidos ou que têm algo em comum, com a imagem de antes e a da correção. Procure cada um no seu desenho antes, durante e depois de pintar. O aprendizado diz o que precisa convencer, nunca a forma a repetir.
- Diga o que vai aproveitar de cada uma, como o jeito de agrupar a luz ou de separar materiais, e crie uma composição original. Nunca decalque, copie nem reconstrua uma referência. Cite as que usou em `consulted` ao enviar a peça. Referência não é arte aprovada.

## Animação e conclusão

- Planeje poses-chave, intermediários, timing, spacing, frames, durações e tags antes de finalizar.
- Traduza verbos de movimento em critérios visuais verificáveis antes de pintar. Em salto ou pulo, inclua decolagem, pelo menos uma pose inteiramente no ar com espaço transparente sob os pés/corpo e aterrissagem; não confunda alongamento preso ao chão com pose aérea. Em idle, só mantenha contato constante quando esse for realmente o movimento solicitado.
- Antes de dar um desenho por pronto, chame `review_artwork`, olhe cada imagem que ela devolve e responda ponto por ponto: encontro das partes, luz, volume, anatomia e coerência. Informe em `lights` o que brilha no desenho. Diga o que a imagem mostra, e não o que se pretendia. Corrija o que achar e revise de novo. Em animação, faça isso nas poses-chave.
- Tudo o que você contaria ao usuário como fraco entra nessa revisão, em `weak-1`, `weak-2`. Enquanto algo puder melhorar, continue refinando antes de pedir a aprovação dele. Mostrar versões para ele escolher também é pedir. Use `limit` só para o que você tentou e não melhorou, ou custou mais do que deu, e para a parte que o usuário pediu para manter. Num lugar que ele já criticou, você não decide que é pequeno ou limite: continue, ou pergunte a ele com `asIs`, contando o que ficou e o que tentou.
- Com `prepare_art_review`, peça o olhar de quem não desenhou: um subagente ou outra sessão com contexto novo, ou uma pessoa. Entregue só o caminho que a ferramenta devolve. Não diga nada do desenho, do que foi corrigido, nem dos seus motivos. O pedido do usuário vai em `asked`, e a ferramenta o mostra na hora certa. Se o revisor não viu algo que você tinha visto, a revisão não vale: descubra por que e peça outra. Para isso, ligue o conjunto `review` em `ASEPRITE_TOOLSETS`.
- `library_query` mostra também o que o usuário já disse da arte do projeto. Use isso antes de desenhar. Quando ele comentar uma arte, a maneira de pintar ou um conjunto de referências de que gosta, registre com `library_record_feedback`, sem tratar elogio como aprovação.
- Quando ele criticar uma arte, guarde também o que você aprendeu: as palavras dele com `library_record_feedback`, o diagnóstico, a região e o princípio com `library_record_lesson`, e a arte corrigida com `library_record_correction`. O diagnóstico é seu e fica separado das palavras dele. A correção só vira bom exemplo quando ele aprovar. Elogio não é aprovação.
- Renderize um preview, execute a análise temporal e faça a autorrevisão antes de salvar.
- Na revisão final, obtenha um PNG de cada frame com `get_canvas` e uma visão temporal em PNG (filmstrip/spritesheet) com a ferramenta de preview apropriada. Quando o usuário pedir exportação, gere também o spritesheet PNG com `export_animation` e confirme o caminho gravado.
- Trate a escala e as dimensões retornadas por previews como propriedades da mídia de revisão. Elas nunca justificam `resize_canvas`; preserve as dimensões solicitadas do sprite original.
- Se o sprite ativo mudar após um preview, pare as edições e recupere ou reabra o projeto original. Nunca redimensione, desfaça ou “conserte” um documento temporário de preview.
- No Gemini/Antigravity, o agente principal deve chamar um subagente independente de revisão pela função nativa de subagentes/tarefas antes de concluir. Não substitua essa etapa por autorrevisão do mesmo agente. Se o recurso não estiver disponível, informe que a revisão independente não foi concluída.
- Entregue ao subagente os PNGs atuais de todos os frames e o filmstrip/spritesheet PNG. O revisor deve analisar tanto a animação (intenção do movimento, poses, timing, spacing, arco, contato/decolagem/aterrissagem, jitter, flicker e loop) quanto a pixel art (silhueta, volume, clusters, paleta, iluminação, pixels órfãos, banding e pillow shading). O MCP fornece ferramentas e evidências; ele não inicia outro cliente nem executa `agy` por conta própria.
- Depois de qualquer correção visual, gere um novo preview e repita as revisões exigidas.
- Salve o projeto `.aseprite` somente ao final, salvo quando o usuário solicitar checkpoint ou recuperação.
- Não sobrescreva arquivos sem confirmação explícita.
- Verifique o projeto salvo e as exportações antes de declarar sucesso.

## Evidência mínima

Não afirme que desenhou ou concluiu uma animação sem receber sucesso das operações de edição, inspecionar os frames pelo MCP e renderizar um preview atual.
