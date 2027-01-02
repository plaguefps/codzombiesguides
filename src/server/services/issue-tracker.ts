import { Array as Arr, Config, Context, Effect, Layer, Predicate, Redacted, Schema } from "effect"
import { GraphQL, GraphQLClient, GraphQLGroup, GraphQLProtocol } from "effect/graphql"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"
import { describeFeedback, type Feedback } from "@/server/describe-feedback"

export class CreateIssueError extends Schema.TaggedError<
	CreateIssueError,
	{ readonly brand: unique symbol }
>()("CreateIssueError", {
	cause: Schema.Defect(),
}) {}

export class UploadImageError extends Schema.TaggedError<
	UploadImageError,
	{ readonly brand: unique symbol }
>()("UploadImageError", {
	cause: Schema.Defect(),
}) {}

interface FeedbackImage {
	readonly contentType: string
	readonly bytes: Uint8Array
}

export interface IssueTrackerService {
	/** Puts an image in Linear's storage and returns its address there. */
	readonly uploadImage: (
		image: FeedbackImage,
		filename: string,
	) => Effect.Effect<string, UploadImageError>
	readonly createIssue: (data: Feedback) => Effect.Effect<boolean, CreateIssueError>
}

export class IssueTracker extends Context.Service<IssueTracker, IssueTrackerService>()(
	"cod-zombies/server/services/issue-tracker/IssueTracker",
) {}

/** Linear "User Feedback" label UUID. */
const USER_FEEDBACK_LABEL_ID = "c5154d91-ffed-4d2d-afe8-1e4777a3a908"

export const IssueCreateMutation = GraphQL.mutation("IssueCreate", {
	document: `mutation IssueCreate($input: IssueCreateInput!) {
	issueCreate(input: $input) {
		success
		issue { id }
	}
}`,
	variables: Schema.Struct({
		input: Schema.Struct({
			title: Schema.String,
			description: Schema.String,
			teamId: Schema.String,
			labelIds: Schema.Array(Schema.String),
		}),
	}),
	result: Schema.Struct({
		issueCreate: Schema.NullOr(
			Schema.Struct({
				success: Schema.Boolean,
				issue: Schema.Struct({ id: Schema.String }).pipe(Schema.NullOr, Schema.optionalKey),
			}),
		),
	}),
})

const HttpsAddress = Schema.String.pipe(Schema.check(Schema.isPattern(/^https:\/\/[^\s<>]+$/)))

/** Asks for an address to put a file at, which works for a minute. */
export const FileUploadMutation = GraphQL.mutation("FileUpload", {
	document: `mutation FileUpload($contentType: String!, $filename: String!, $size: Int!) {
	fileUpload(contentType: $contentType, filename: $filename, size: $size) {
		success
		uploadFile { uploadUrl assetUrl headers { key value } }
	}
}`,
	variables: Schema.Struct({
		contentType: Schema.String,
		filename: Schema.String,
		size: Schema.Int,
	}),
	result: Schema.Struct({
		fileUpload: Schema.Struct({
			success: Schema.Boolean,
			uploadFile: Schema.NullOr(
				Schema.Struct({
					uploadUrl: HttpsAddress,
					assetUrl: HttpsAddress,
					headers: Schema.Array(Schema.Struct({ key: Schema.String, value: Schema.String })),
				}),
			),
		}),
	}),
})

export const IssueTrackerGraphQLGroup = GraphQLGroup.make(IssueCreateMutation, FileUploadMutation)

const makeIssueTracker = Effect.gen(function* () {
	const apiKey = yield* Config.Redacted("LINEAR_API_KEY")
	const teamId = yield* Config.NonEmptyString("LINEAR_TEAM_ID")

	const httpClient = yield* HttpClient.HttpClient

	const linearHttpClient = httpClient.pipe(
		HttpClient.mapRequest(request =>
			request.pipe(
				// Personal Linear API keys use a raw Authorization value (no Bearer prefix).
				HttpClientRequest.setHeader("Authorization", Redacted.value(apiKey)),
			),
		),
	)

	const protocolLayer = GraphQLProtocol.layerHttp({
		url: "https://api.linear.app/graphql",
	}).pipe(Layer.provide(Layer.succeed(HttpClient.HttpClient, linearHttpClient)))

	const client = yield* GraphQLClient.make(IssueTrackerGraphQLGroup).pipe(
		// The protocol layer is an internal dependency of this service constructor.
		// oxlint-disable-next-line effecttsgo/strict-effect-provide
		Effect.provide(protocolLayer),
	)

	const createIssue = Effect.fn("IssueTracker.createIssue")(function* (data: Feedback) {
		const response = yield* client
			.IssueCreate({
				input: {
					title: data.title,
					description: describeFeedback(data),
					teamId,
					labelIds: [USER_FEEDBACK_LABEL_ID],
				},
			})
			.pipe(Effect.mapError(cause => CreateIssueError.make({ cause })))

		if (response.issueCreate?.success !== true) {
			return yield* CreateIssueError.make({
				cause: "Linear issueCreate returned unsuccessful",
			})
		}

		return true
	})

	const storage = httpClient.pipe(HttpClient.filterStatusOk, HttpClient.withScope)

	const uploadImage = Effect.fn("IssueTracker.uploadImage")(
		function* ({ contentType, bytes }: FeedbackImage, filename: string) {
			const { fileUpload } = yield* client.FileUpload({
				contentType,
				filename,
				size: bytes.byteLength,
			})

			if (!fileUpload.success || fileUpload.uploadFile === null)
				return yield* UploadImageError.make({ cause: "Linear fileUpload returned unsuccessful" })

			const { uploadUrl, assetUrl, headers } = fileUpload.uploadFile

			// The storage is another host, so this client doesn't send the key.
			yield* HttpClientRequest.put(uploadUrl).pipe(
				HttpClientRequest.bodyUint8Array(bytes, contentType),
				HttpClientRequest.setHeader("Cache-Control", "public, max-age=31536000"),
				HttpClientRequest.setHeaders(Arr.map(headers, ({ key, value }) => [key, value] as const)),
				storage.execute,
				// Closes the response, which nobody reads.
				Effect.scoped,
				// The storage takes the headers it named, and has no use for our trace.
				Effect.provideService(HttpClient.TracerPropagationEnabled, false),
			)

			return assetUrl
		},
		Effect.mapError(cause =>
			Predicate.isTagged(cause, "UploadImageError") ? cause : UploadImageError.make({ cause }),
		),
	)

	return IssueTracker.of({ createIssue, uploadImage })
})

export const issueTrackerLayerNoDeps = Layer.effect(IssueTracker, makeIssueTracker)

export const issueTrackerLayer = Layer.provide(issueTrackerLayerNoDeps, FetchHttpClient.layer)
