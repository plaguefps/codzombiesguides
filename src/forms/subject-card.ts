import type { Drawn } from "@/types/ui"
import type { Html } from "effect/ui/html"
import { cn } from "cn"
import { X } from "lucide"
import { Icon } from "@/components/icons/icon"
import { Image } from "@/components/image"
import { Button } from "@/components/ui/button"
import { FeedbackSubject } from "@/forms/schemas"

/** The passage or image feedback is about, over the form, with a button that leaves it out. */
export const SubjectCard = <M>(
	h: Html.H<M>,
	{ about, onRemove }: { readonly about: FeedbackSubject; readonly onRemove: M },
) => {
	const card = (kind: "passage" | "image", content: Drawn<M>) =>
		h.div
			.class(cn("relative flex flex-col gap-2 rounded-lg border bg-muted/50 p-3"))
			.attrs({ role: "group", "aria-label": `About this ${kind}`, "data-slot": "feedback-subject" })
			.children(
				h.p.class(cn("pr-8 text-xs text-muted-foreground")).children(`About this ${kind}`),
				content,
				Button(h, {
					variant: "ghost",
					size: "icon-sm",
					class: cn("absolute top-1.5 right-1.5"),
				})
					.on("click", onRemove)
					.children(Icon(h, X), h.span.class(cn("sr-only")).children(`Remove this ${kind}`)),
			)

	return FeedbackSubject.match(about, {
		None: () => null,
		Passage: ({ text }) =>
			card(
				"passage",
				h.blockquote.class(cn("line-clamp-4 border-l-2 pl-3 break-words")).children(text),
			),
		Image: ({ src, caption }) =>
			card(
				"image",
				h.div.class(cn("flex items-center gap-3")).children(
					Image(h, {
						src,
						alt: "",
						width: 96,
						height: 54,
						class: cn("aspect-video w-24 shrink-0 rounded-md object-cover"),
					}),
					h.p
						.class(cn("line-clamp-3 min-w-0 break-words"))
						.children(caption ?? "Without a caption"),
				),
			),
	})
}
