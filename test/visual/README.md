# Conjuntos de imagens certas e erradas

Sprites próprios e fictícios que medem o que o lint e a análise temporal enxergam. Cada caso é uma imagem ou sequência correta (`sound`) ou com um defeito plantado (`defect`), em dez problemas: proporção, tremor, pé que desliza, peça que some, inconsistência entre frames, contorno quebrado, paleta, iluminação, quadro intermediário e superfície (preenchimento liso e emenda de tile).

| Conjunto | Para que serve | Quando roda |
|---|---|---|
| `sets/tuning.ts` | Escrever e ajustar regras | Sempre, com `npm test` |
| `sets/variations.ts` | Ver se a mesma animação recebe a mesma resposta com outra amplitude, outra quantidade de frames e com ou sem repetição, e se o defeito de dois frames seguidos é visto | Sempre, com `npm test` |
| `sets/validation.ts` | Conferir as regras prontas | Só com `npm run test:visual:validation` |

## Regras de uso

- **Ajuste e validação não se misturam:** personagens, tamanhos, movimentos e defeitos diferentes, e nenhuma imagem em comum.
- **A validação foi congelada antes das regras.** `validation.lock.json` guarda a impressão de cada caso, e um teste falha se uma imagem ou um rótulo mudar.
- **Não ajuste regra olhando para a validação.** Se ela mostrar uma falha, crie no conjunto de ajuste casos novos do mesmo tipo de problema, corrija a regra por eles e só então confira de novo.
- **Acerto:** um aviso (`warning`) que aponta o frame ou a região do defeito e vem de uma regra feita para aquele problema (`RULES_FOR`, em `support/cases.ts`). Um aviso de outra regra pode ser coincidência e aparece só como segundo número.
- **Alarme falso:** qualquer aviso numa imagem correta. Uma observação (`info`) não é acusação e não entra na conta, menos em preenchimento liso e tile que repete, onde nada deve aparecer.
- **Totais separados** para imagem parada e sequência, porque são analisadores diferentes.
- **O comando de validação mostra só os totais.** Os nomes dos casos aparecem com `SHOW_VALIDATION_CASES=1`, para uso de quem revisa.
- **Limite:** são sprites pequenos, feitos para o teste. Um bom resultado aqui não prova o mesmo resultado em arte final.

## Encontro de partes, luz e volume

`review/` mede as dúvidas de `review_artwork` em desenho parado. Tem o seu conjunto de ajuste (`tuning.ts`) e o seu de validação (`validation.ts`), congelado em `review/validation.lock.json`, com as mesmas regras de uso.

- **Acerto:** uma dúvida sobre aquele aspecto que encosta na região do defeito. **Alarme falso:** qualquer dúvida sobre aquele aspecto num desenho correto.
- **Luz:** a posição da fonte é declarada em cada caso, como o agente faz em `lights`. Sem isso o servidor só sugere o que talvez brilhe e não põe nada em dúvida, porque amarelo claro também é ouro ou flor.
- **Desenhos `later-`:** feitos depois que a primeira medida mostrou erros na luz, e congelados antes da segunda.
- **Fora da medida:** força da luz, anatomia, desenho das sombras dentro de uma peça e coerência de acabamento. Para isso há só a imagem e a pergunta.
