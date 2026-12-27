import { cn } from "cn"
import { makeFormDialog } from "@/forms/form-dialog"
import { optionalEmail } from "@/forms/rules"
import { FormSubmission } from "@/forms/send-form"

export const FeedbackDialog = makeFormDialog({
	name: "FeedbackForm",
	title: "Feedback Submission",
	description: "Submit feedback to help us improve the site.",
	hideDescription: true,
	submitLabel: "Submit Feedback",
	pendingLabel: "Submitting...",
	sentTitle: "Feedback submitted successfully!",
	failedTitle: "Failed to submit feedback!",
	takesImages: true,
	fields: {
		email: {
			label: "Email (optional)",
			description: "Email you want to be contacted at in case we need to follow up.",
			placeholder: "you@example.com",
			type: "email",
			autocomplete: "email",
			reserveErrorLine: true,
			...optionalEmail,
		},
		feedback: {
			label: "Message",
			description:
				"Please provide as much detail as possible. We also receive the address of the page you're on.",
			placeholder: "What can we improve?",
			type: "message",
			messageClass: cn("min-h-24"),
			reserveErrorLine: true,
			requiredError: "Feedback is required.",
		},
	},
	toSubmission: ({ email, feedback }, { about, images }) =>
		FormSubmission.Feedback({ title: "Feedback Form Submission", email, feedback, about, images }),
})
