import { Effect } from "effect"
import { Mount } from "effect/ui"
import { HtmlSubscription } from "effect/ui/html"
import { TOUCH } from "@/utils/constants"

/** Focused where nobody sees it. Its text is 16px, as iOS zooms in on anything smaller. */
const placeholder = (document: Document) => {
	const input = document.createElement("input")

	input.tabIndex = -1
	input.setAttribute("aria-hidden", "true")
	input.style.cssText =
		"position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;font-size:16px;pointer-events:none"

	return input
}

/**
 * Opens a phone's keyboard on the tap that opens a search. iOS shows it only for a field focused during
 * the tap, and the kit focuses the search's a few frames later, or once its code has loaded. So the tap
 * focuses that field itself, or until there is one, another that keeps the keyboard up for it. Goes
 * around the search's button.
 */
export const HoldKeyboard = Mount.make("HoldKeyboard", {}, (root: HTMLElement) =>
	Effect.gen(function* () {
		const media = yield* HtmlSubscription.MediaQueries
		const signal = yield* Effect.abortSignal
		const document = root.ownerDocument
		// The id of the search that the press under way opens.
		let opening: string | null = null

		// Read before the click, which has already opened the search once it gets here.
		root.addEventListener(
			"pointerdown",
			({ target }) => {
				const button = target instanceof Element ? target.closest("[data-dialog-trigger]") : null

				opening =
					button?.getAttribute("aria-expanded") === "false"
						? button.getAttribute("data-dialog-trigger")
						: null
			},
			{ signal },
		)

		root.addEventListener(
			"click",
			() => {
				const id = opening
				opening = null

				if (id === null || media.matches(TOUCH) !== true) return
				const box = document.getElementById(id)?.querySelector("input")

				box?.focus({ preventScroll: true })

				// Refused while the search is still hidden, as Firefox shows it a moment later.
				if (box !== undefined && box !== null && document.activeElement === box) return
				const input = placeholder(document)

				input.addEventListener("blur", () => input.remove(), { once: true })
				document.body.append(input)
				input.focus({ preventScroll: true })
			},
			{ signal },
		)

		return yield* Effect.never
	}),
)
