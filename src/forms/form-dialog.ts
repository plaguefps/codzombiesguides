import type { FormSubmission } from "@/forms/send-form"
import { cn } from "cn"
import { Array as Arr, Layer, Option, Record as Rec, Schema } from "effect"
import { Command, Component, UiSchema, Validation } from "effect/ui"
import { Html, HtmlCommand, HtmlSubscription } from "effect/ui/html"
import { ToastProvider } from "effect/ui/kit"
import { Send } from "lucide"
import { Icon } from "@/components/icons/icon"
import { TooltipShortcut } from "@/components/tooltip-shortcut"
import { Button } from "@/components/ui/button"
import { Dialog } from "@/components/ui/dialog"
import { FieldGroup } from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"
import { Tooltip } from "@/components/ui/tooltip"
import {
	AddedImages,
	AddImages,
	ChosenImage,
	imageCommandsLayer,
	RemoveImages,
} from "@/forms/chosen-images"
import { formToast } from "@/forms/form-toast"
import { ImageField } from "@/forms/image-field"
import { FormResult } from "@/forms/rpc"
import { FeedbackSubject } from "@/forms/schemas"
import { SendForm, sendFormLayer } from "@/forms/send-form"
import { SubjectCard } from "@/forms/subject-card"
import { TextField, type TextFieldOptions } from "@/forms/text-field"

interface FormField
	extends
		Omit<TextFieldOptions<never>, "id" | "state" | "required" | "isFirst" | "onUpdate" | "onBlur">,
		Pick<Validation.FieldOptions<Schema.String, Record<string, string>>, "rules"> {
	/** The error of an empty field. Leave it out for an optional one. */
	readonly requiredError?: string
}

interface FormDialogOptions<Name extends string> {
	readonly name: string
	readonly title: string
	readonly description: string
	readonly hideDescription?: boolean
	readonly fields: { readonly [K in Name]: FormField }
	readonly toSubmission: (
		values: { readonly [K in Name]: string },
		context: { readonly about: FeedbackSubject; readonly images: ReadonlyArray<string> },
	) => FormSubmission
	/** Lets the visitor add images, whose addresses `toSubmission` gets. */
	readonly takesImages?: boolean
	readonly submitLabel: string
	readonly pendingLabel: string
	readonly sentTitle: string
	readonly failedTitle: string
}

export const FormElement = Html.ref("FormElement", "form")

export const FormDialogEvents = UiSchema.TaggedEnum({ RequestedClose: {}, RemovedSubject: {} })

const FormDialogMessage = UiSchema.TaggedEnum({
	Toggled: { open: Schema.Boolean },
	Closed: {},
	ChangedField: { name: Schema.String, value: Schema.String },
	LeftField: { name: Schema.String },
	RemovedSubject: {},
	ChoseImages: { files: Schema.Array(Schema.instanceOf(File)) },
	AddedImages: AddedImages.fields,
	RemovedImage: { url: Schema.String },
	SubmittedForm: {},
	CompletedSend: { result: FormResult },
})

const removeImages = (images: ReadonlyArray<ChosenImage>) =>
	RemoveImages.make({ urls: Arr.map(images, ({ url }) => url) }).pipe(Command.asNoop)

export const makeFormDialog = <const Name extends string>(options: FormDialogOptions<Name>) => {
	const fields: Record<string, FormField> = options.fields
	const { takesImages = false } = options

	const validation = Validation.make(
		Rec.map(fields, ({ requiredError, rules }) => ({ required: requiredError, rules })),
		{ mode: "onBlur" },
	)

	const emptyForm = () => ({
		form: validation.init(Rec.map(fields, () => "")),
		images: [],
		imageProblem: null,
	})

	return Html.component({
		name: `${options.name}Dialog`,
		props: Schema.Struct({
			open: Schema.Boolean,
			id: Schema.String,
			triggerId: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
			about: Schema.optionalKey(FeedbackSubject),
		}),
		model: Schema.Struct({
			sending: Schema.Boolean,
			form: validation.State,
			images: Schema.Array(ChosenImage),
			imageProblem: Schema.NullOr(Schema.String),
		}),
		message: FormDialogMessage,
		events: FormDialogEvents,
		restore: false,
	})
		.make({
			init: () => ({ sending: false, ...emptyForm() }),
			onPropsChange: ({ open }, previous) =>
				previous.open && !open ? FormDialogMessage.Closed() : undefined,
			update: {
				Toggled: ($, { open }) => (open ? $.model : $.emit(FormDialogEvents.RequestedClose())),
				Closed: $ => {
					const { images } = $.model
					const closed = $.evolve(emptyForm())

					return Arr.isReadonlyArrayEmpty(images) ? closed : closed.run(removeImages(images))
				},
				ChangedField: ($, { name, value }) => $.evolve({ form: validation.change(name, value) }),
				// Closing takes the focus from a field too, after the form is empty again.
				LeftField: ($, { name }) =>
					$.props.open ? $.evolve({ form: validation.blur(name) }) : $.model,
				// The button that removes it leaves with it, and focus would fall out of the dialog.
				RemovedSubject: $ =>
					$.emit(FormDialogEvents.RemovedSubject()).run(
						HtmlCommand.focus(FormElement, () => Component.noop),
					),
				ChoseImages: ($, { files }) =>
					$.run(AddImages.make({ files }).pipe(Command.map(FormDialogMessage.AddedImages))),
				AddedImages: ($, { images, problem }) =>
					$.props.open
						? $.evolve({ images: Arr.appendAll($.model.images, images), imageProblem: problem })
						: $.run(removeImages(images)),
				// Its button leaves with it, as above.
				RemovedImage: ($, { url }) =>
					$.evolve({
						images: Arr.filter($.model.images, image => image.url !== url),
						imageProblem: null,
					})
						.run(RemoveImages.make({ urls: [url] }).pipe(Command.asNoop))
						.run(HtmlCommand.focus(FormElement, () => Component.noop)),
				SubmittedForm: $ => {
					if ($.model.sending) return $.model

					const form = validation.submit($.model.form)

					return Option.match(validation.validate(form).value, {
						onNone: () => $.evolve({ form }),
						onSome: values =>
							$.evolve({ form, sending: true }).run(
								SendForm.make({
									// SAFETY: the form was made with exactly these fields.
									submission: options.toSubmission(values as { readonly [K in Name]: string }, {
										about: $.props.about ?? FeedbackSubject.None(),
										images: Arr.map($.model.images, ({ url }) => url),
									}),
								}).pipe(Command.map(result => FormDialogMessage.CompletedSend({ result }))),
							),
					})
				},
				CompletedSend: ($, { result }) => {
					const sent = $.evolve({ sending: false })

					return (result.success ? sent.emit(FormDialogEvents.RequestedClose()) : sent).send(
						ToastProvider,
						formToast(options.name, result, {
							sent: options.sentTitle,
							failed: options.failedTitle,
						}),
					)
				},
			},
			subscriptions: ({ props }) => [
				HtmlSubscription.shortcuts(
					props.open
						? [
								{
									key: "Enter",
									mod: true,
									whileTyping: true,
									whileModal: true,
									message: FormDialogMessage.SubmittedForm(),
								},
							]
						: [],
				),
			],
			view: (h, { sending, form, images, imageProblem }) => {
				const validated = validation.validate(form)
				const { about = FeedbackSubject.None() } = h.props
				const hasSubject = !FeedbackSubject.guards.None(about)

				return Dialog(h, {
					id: h.props.id,
					triggerId: h.props.triggerId ?? null,
					open: h.props.open,
					onToggle: open => FormDialogMessage.Toggled({ open }),
					title: options.title,
					description: options.description,
					hideDescription: options.hideDescription ?? false,
					class: cn("rounded-lg", takesImages && "max-h-[calc(100dvh-2rem)] overflow-y-auto"),
					content: h.form
						.ref(FormElement)
						.class(cn("flex w-full flex-col outline-none"))
						.attr("tabindex", h.props.about !== undefined || takesImages ? "-1" : undefined)
						.on("submit", FormDialogMessage.SubmittedForm())
						.on(
							"paste",
							// An app that copies text may add a picture of it, which nobody means to send.
							({ files, text }) =>
								takesImages && text === "" && Arr.isReadonlyArrayNonEmpty(files)
									? FormDialogMessage.ChoseImages({ files })
									: undefined,
							{ preventDefault: true },
						)
						.children(
							h.div.class(cn("space-y-6 pb-4")).children(
								SubjectCard(h, { about, onRemove: FormDialogMessage.RemovedSubject() }),
								FieldGroup(h).children(
									...Arr.map(Rec.toEntries(fields), ([name, field]) => {
										const state = validated.fields[name]

										return (
											state !== undefined &&
											TextField(h, {
												...field,
												id: h.id(name),
												required: field.requiredError !== undefined,
												state,
												isFirst: hasSubject && field.type === "message",
												onUpdate: value => FormDialogMessage.ChangedField({ name, value }),
												onBlur: FormDialogMessage.LeftField({ name }),
											}).key(name)
										)
									}),
									takesImages &&
										ImageField(h, {
											id: h.id("images"),
											images,
											problem: imageProblem,
											onChoose: files => FormDialogMessage.ChoseImages({ files }),
											onRemove: url => FormDialogMessage.RemovedImage({ url }),
										}),
								),
							),
							h.div.class(cn("mt-4 flex items-center justify-between")).children(
								Button(h, { variant: "destructive" })
									.on("click", FormDialogMessage.Toggled({ open: false }))
									.children("Cancel"),
								Tooltip(h, {
									side: "bottom",
									trigger: Button(h)
										.attr("type", "submit")
										.disabled(sending)
										.children(
											sending
												? [Spinner(h), options.pendingLabel]
												: h.span
														.class(cn("flex items-center justify-center gap-2 font-medium"))
														.children(
															Icon(h, Send, cn("size-4")),
															h.span.children(options.submitLabel),
														),
										),
									content: TooltipShortcut(h, { keys: "Mod+Enter" }),
								}),
							),
						),
				})
			},
		})
		.pipe(
			// Each dialog keeps its own images, and releases them with itself.
			Component.provide(Layer.merge(sendFormLayer, imageCommandsLayer), { local: true }),
		)
}
