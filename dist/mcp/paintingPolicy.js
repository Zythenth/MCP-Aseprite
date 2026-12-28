/**
 * How painting goes, in the words that every guide uses: the instructions of the server, the
 * descriptions of the tools and the skill of this repository. The extension in Aseprite imposes it.
 */
export const PAINTING_POLICY = {
    en: {
        summary: "Observe, plan one intervention, paint it, observe the result, evaluate it, decide what comes next.",
        steps: [
            "Observe: call observe_painting on the layer and frame to paint. It returns the sprite as it is now, a close view of the last change, and an authorization for a single intervention.",
            "Plan: from that picture, choose one thing to do, small enough to judge by itself, such as the back of the head or the shadow under the arm.",
            "Paint: send it with paint_intervention, the authorization and its intention. Any other painting tool also takes them. The limits are the ones in the answer of observe_painting. Cover a large mass with one filled shape or one fill, alone.",
            "Observe the result: look at the picture that comes back, before anything else is sent.",
            "Evaluate: the next observe_painting asks for the resultId, which is the number written under that picture, and, in evaluation, for what it shows. Say what is there, right or wrong, and not what was meant.",
            "Decide: continue, or correct, with decision. When it made the drawing worse, use undo_intervention.",
        ],
        rules: [
            "Never write the whole drawing first and then send it in parts. Each intervention is decided from the picture of the one before it.",
            "The authorization ends when anything changes in the sprite, also when the user draws. Then observe again.",
            "Tools that make whole frames only show a proposal while the sprite is painted in steps. Paint from it, a part at a time.",
            "A new picture between interventions is imposed. Understanding it is up to you, and an evaluation is not an approval of the user.",
            "Only the user can change the limits or turn the steps off, in the window of the extension. Do not ask for that to go faster.",
        ],
    },
    pt: {
        summary: "Observar, planejar uma intervenção, pintar, observar o resultado, avaliar e decidir a próxima.",
        steps: [
            "Observar: chame `observe_painting` na camada e no frame em que vai pintar. Ela devolve o sprite como está, de perto a última parte alterada, e uma autorização para uma única intervenção.",
            "Planejar: a partir dessa imagem, escolha uma coisa só, pequena o bastante para ser julgada sozinha, como a nuca ou a sombra debaixo do braço.",
            "Pintar: envie com `paint_intervention`, a autorização e a intenção. Qualquer outra ferramenta de pintura também as aceita. Os limites são os da resposta de `observe_painting`. Cubra uma massa grande com uma forma preenchida ou um balde de tinta, sozinhos.",
            "Observar o resultado: olhe a imagem que volta antes de enviar qualquer outra coisa.",
            "Avaliar: a próxima `observe_painting` pede o `resultId`, que é o número escrito embaixo dessa imagem, e, em `evaluation`, o que ela mostra. Diga o que está lá, certo ou errado, e não o que se pretendia.",
            "Decidir: seguir ou corrigir, em `decision`. Quando o desenho piorou, use `undo_intervention`.",
        ],
        rules: [
            "Nunca escreva o desenho inteiro antes para depois enviá-lo em partes. Cada intervenção é decidida pela imagem da anterior.",
            "A autorização acaba quando qualquer coisa muda no sprite, também quando o usuário desenha. Observe de novo.",
            "Ferramentas que fazem frames inteiros só mostram uma proposta enquanto o sprite é pintado em etapas. Pinte a partir dela, uma parte por vez.",
            "Uma imagem nova entre intervenções é imposta. Entendê-la é com você, e uma avaliação sua não é aprovação do usuário.",
            "Só o usuário muda os limites ou desliga as etapas, na janela da extensão. Não peça isso para ir mais rápido.",
        ],
    },
};
/** The policy as a list, the same in every place that has it. */
export function paintingPolicyText(language) {
    const { summary, steps, rules } = PAINTING_POLICY[language];
    return [summary, "", ...steps.map((step, index) => `${index + 1}. ${step}`), "", ...rules.map((rule) => `- ${rule}`)].join("\n");
}
//# sourceMappingURL=paintingPolicy.js.map