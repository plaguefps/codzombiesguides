import { Array as Arr, Context, Effect, HashMap, Layer, Option, Ref, Schema } from "effect"
import { Command } from "effect/ui"
import { HtmlFiles } from "effect/ui/html"
import {
	imageProblems,
	imageTypeOf,
	MAX_IMAGE_BYTES,
	MAX_IMAGES,
	SIGNATURE_BYTES,
} from "@/forms/images"

/** An image in the form. Its file can't be part of a Model, which has to be plain data. */
export const ChosenImage = Schema.Struct({
	name: Schema.String,
	/** An address of the file in this page, for its preview. No two images share one. */
	url: Schema.String,
})

export type ChosenImage = typeof ChosenImage.Type

export const AddedImages = Schema.Struct({
	images: Schema.Array(ChosenImage),
	/** Why a file was left out, or null when all of them were added. */
	problem: Schema.NullOr(Schema.String),
})

export type AddedImages = typeof AddedImages.Type

/** The files behind the images in a form. */
export class ChosenImages extends Context.Service<
	ChosenImages,
	{
		/** Keeps the files that can be sent, up to what a form takes. */
		readonly add: (files: ReadonlyArray<File>) => Effect.Effect<AddedImages>
		readonly remove: (urls: ReadonlyArray<string>) => Effect.Effect<void>
		readonly bytesOf: (
			urls: ReadonlyArray<string>,
		) => Effect.Effect<ReadonlyArray<Uint8Array>, HtmlFiles.FileReadError>
	}
>()("cod-zombies/forms/chosen-images/ChosenImages") {}

const problemOf = Effect.fnUntraced(
	function* (file: File) {
		if (file.size > MAX_IMAGE_BYTES) return imageProblems.tooLarge
		const start = yield* HtmlFiles.readAsBytes(file.slice(0, SIGNATURE_BYTES))

		return Option.isNone(imageTypeOf(start)) ? imageProblems.notAnImage : null
	},
	Effect.catchTag("FileReadError", () => Effect.succeed(imageProblems.notAnImage)),
)

/** Give each form its own. The previews it made are released with the form. */
export const chosenImagesLayer = Layer.effect(
	ChosenImages,
	Effect.gen(function* () {
		const chosen = yield* Ref.make(HashMap.empty<string, File>())

		const remove = (urls: ReadonlyArray<string>) =>
			Ref.update(chosen, HashMap.removeMany(urls)).pipe(
				Effect.andThen(Effect.sync(() => Arr.forEach(urls, url => URL.revokeObjectURL(url)))),
			)

		yield* Effect.addFinalizer(() =>
			Ref.get(chosen).pipe(
				Effect.map(HashMap.keys),
				Effect.flatMap(urls => remove(Arr.fromIterable(urls))),
			),
		)

		return ChosenImages.of({
			add: Effect.fnUntraced(function* (files) {
				const checked = yield* Effect.forEach(
					files,
					file => Effect.map(problemOf(file), problem => ({ file, problem })),
					{ concurrency: MAX_IMAGES },
				)

				const sound = Arr.filter(checked, ({ problem }) => problem === null)
				const held = yield* Ref.get(chosen)

				const kept = Arr.map(Arr.take(sound, MAX_IMAGES - HashMap.size(held)), ({ file }) => ({
					file,
					url: URL.createObjectURL(file),
				}))

				yield* Ref.update(
					chosen,
					HashMap.setMany(Arr.map(kept, ({ file, url }) => [url, file] as const)),
				)

				return {
					images: Arr.map(kept, ({ file, url }) => ({ name: file.name, url })),
					problem:
						Arr.findFirst(checked, ({ problem }) => problem !== null).pipe(
							Option.map(({ problem }) => problem),
							Option.getOrNull,
						) ?? (kept.length < sound.length ? imageProblems.tooMany : null),
				}
			}),
			remove,
			bytesOf: urls =>
				Ref.get(chosen).pipe(
					Effect.map(files => Arr.getSomes(Arr.map(urls, url => HashMap.get(files, url)))),
					Effect.flatMap(Effect.forEach(HtmlFiles.readAsBytes, { concurrency: MAX_IMAGES })),
				),
		})
	}),
)

/** Reads the start of each file and keeps the images among them. */
export class AddImages extends Command.Service<AddImages>()("forms/AddImages", {
	args: { files: Schema.Array(Schema.instanceOf(File)) },
	success: AddedImages,
	mode: "queue",
}) {}

export class RemoveImages extends Command.Service<RemoveImages>()("forms/RemoveImages", {
	args: { urls: Schema.Array(Schema.String) },
}) {}

export const imageCommandsLayer = Layer.mergeAll(
	AddImages.toLayer(
		Effect.map(
			ChosenImages,
			images =>
				({ files }) =>
					images.add(files),
		),
	),
	RemoveImages.toLayer(
		Effect.map(
			ChosenImages,
			images =>
				({ urls }) =>
					images.remove(urls),
		),
	),
).pipe(Layer.provide(chosenImagesLayer))
