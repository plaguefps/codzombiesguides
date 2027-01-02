import type { ChosenImage } from "@/forms/chosen-images"
import type { Html } from "effect/ui/html"
import { cn } from "cn"
import { Array as Arr } from "effect"
import { ImagePlus, X } from "lucide"
import { Icon } from "@/components/icons/icon"
import { Button, buttonClass } from "@/components/ui/button"
import { Field, FieldDescription, FieldError } from "@/components/ui/field"
import { ACCEPTED_IMAGES, imageProblems, MAX_IMAGES } from "@/forms/images"

interface ImageFieldOptions<M> {
	readonly id: string
	readonly images: ReadonlyArray<ChosenImage>
	readonly problem: string | null
	readonly onChoose: (files: ReadonlyArray<File>) => M
	readonly onRemove: (url: string) => M
}

/** The images that go with a form, and the button that adds more. */
export const ImageField = <M>(
	h: Html.H<M>,
	{ id, images, problem, onChoose, onRemove }: ImageFieldOptions<M>,
) => {
	const isFull = images.length >= MAX_IMAGES

	return Field(h, { invalid: false }).children(
		h.div.class(cn("flex flex-wrap items-center gap-2")).children(
			...Arr.map(images, ({ name, url }, index) =>
				h.div
					.key(url)
					.class(cn("relative size-16"))
					.children(
						h.img
							.class(cn("size-full rounded-md border object-cover"))
							.attrs({ src: url, alt: name }),
						Button(h, {
							variant: "outline",
							size: "icon-xs",
							class: cn(
								"absolute -top-2 -right-2 rounded-full bg-background dark:bg-background dark:hover:bg-muted pointer-coarse:size-8",
							),
						})
							.on("click", onRemove(url))
							.children(
								Icon(h, X),
								h.span.class(cn("sr-only")).children(`Remove image ${index + 1}`),
							),
					),
			),
			!isFull &&
				h.label
					.class(
						buttonClass({
							variant: "outline",
							size: "sm",
							class: cn(
								"relative cursor-pointer has-focus-visible:border-ring has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50",
							),
						}),
					)
					.children(
						Icon(h, ImagePlus),
						"Add images",
						h.input
							.id(id)
							.class(cn("sr-only"))
							.attrs({
								type: "file",
								accept: ACCEPTED_IMAGES,
								multiple: "",
								"aria-describedby": `${id}-description`,
							})
							// So choosing a file again after removing it counts as a change.
							.value("")
							.on("change", ({ files }) => onChoose(files)),
					),
		),
		FieldDescription(h)
			.id(`${id}-description`)
			.children(
				isFull
					? imageProblems.tooMany
					: `Optional. Choose or paste up to ${MAX_IMAGES} screenshots.`,
			),
		problem !== null && FieldError(h).children(problem),
	)
}
