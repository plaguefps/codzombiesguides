import type { FormResult } from "@/forms/rpc"
import type { TFeedbackPayload } from "@/forms/schemas"
import type { Page } from "@playwright/test"
import { Record as Rec, String as Str } from "effect"
import { FORMS_PATH } from "@/forms/rpc"
import { fakeWorker } from "@/tests/forms/fake-worker"

/** Answers the page's feedback in place of the Worker, and returns what it sends, as it comes in. */
export const interceptFeedback = async (
	page: Page,
	answer: (sent: number) => FormResult = () => ({ success: true, message: "Thanks!" }),
) => {
	const sent: Array<TFeedbackPayload> = []
	const handler = fakeWorker(feedback => answer(sent.push(feedback)))

	await page.route(
		({ pathname }) => Str.startsWith(FORMS_PATH)(pathname),
		async route => {
			const request = route.request()
			const body = request.postDataBuffer()

			const response = await handler(
				new Request(request.url(), {
					method: request.method(),
					headers: request.headers(),
					body: body === null ? null : new Uint8Array(body),
				}),
			)

			await route.fulfill({
				status: response.status,
				headers: Rec.fromEntries(response.headers),
				body: Buffer.from(await response.arrayBuffer()),
			})
		},
	)

	return sent
}
