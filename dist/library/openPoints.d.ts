import type { HeldCause } from "../approval/labels.js";
import type { CandidateCard } from "./cards.js";
/** Something that a version still had open when it was submitted: what it was, and what the agent does about it. */
export interface OpenPoint {
    cause: HeldCause;
    what: string;
    todo: string;
}
/** Read from the card alone, so that it says the same before the person is asked and after they answered. */
export declare function openPoints({ selfReview: own, outsideReview: look, pointedOut }: Pick<CandidateCard, "selfReview" | "outsideReview" | "pointedOut">): OpenPoint[];
/** That somebody who did not make it looked at it, where the project asks for that. */
export declare function missingLook({ outsideReview: look }: Pick<CandidateCard, "outsideReview">): OpenPoint;
/** What nobody but the agent knew when the person approved it in a chat, or undefined when nothing was open. */
export declare function openWhenApproved(card: CandidateCard, asked: boolean): string[] | undefined;
//# sourceMappingURL=openPoints.d.ts.map