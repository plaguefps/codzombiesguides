import type { TFeedbackPayload } from "@/forms/schemas"
import { Effect, Layer } from "effect"
import { HttpRouter, HttpServer } from "effect/http"
import { RpcServer } from "effect/rpc"
import { FORMS_PATH, type FormResult, FormsRpcs, formsSerializationLayer } from "@/forms/rpc"

/** Stands in for the Worker and answers feedback as the test says. It takes no other form. */
export const fakeWorker = (answer: (feedback: TFeedbackPayload) => FormResult) =>
	HttpRouter.toWebHandler(
		RpcServer.layerHttp({ group: FormsRpcs, path: FORMS_PATH, protocol: "http" }).pipe(
			Layer.provide([
				FormsRpcs.toLayer({
					Feedback: feedback => Effect.sync(() => answer(feedback)),
					Contact: () => Effect.die("Unexpected contact form"),
					Subscribe: () => Effect.die("Unexpected subscription"),
					Unsubscribe: () => Effect.die("Unexpected unsubscription"),
				}),
				formsSerializationLayer,
			]),
			Layer.provide(HttpServer.layerServices),
		),
		{ disableLogger: true },
	).handler
