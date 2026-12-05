import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useRef, useState } from "react";
import { api } from "../../convex/_generated/api";
import { labelError } from "../domain/validation";
import { Modal } from "./ui";
import { ValidatedInput } from "./ValidatedInput";
import type { Home, Run } from "./view-types";

type Account = FunctionReturnType<typeof api.accounts.everywhere>[number];

/** The name people see for a budget: "Personal" or "Shared". */
export function budgetLabel(budget: { type: string } | undefined) {
	return budget?.type === "shared" ? "Shared" : "Personal";
}

const sentenceCase = (text: string) =>
	text.charAt(0).toUpperCase() + text.slice(1);

export function AccountOptions({
	account,
	budgets,
	run,
	close,
}: {
	account: Account;
	/** The budgets the user belongs to, including the account's own budget. */
	budgets: Home["spaces"];
	run: Run;
	close: () => void;
}) {
	const saveOptions = useMutation(api.accounts.saveOptions);
	const [pending, setPending] = useState(false);
	const [budgetId, setBudgetId] = useState(account.budgetId);
	const inFlight = useRef(false);
	const home = budgets.find((x) => x._id === account.budgetId);
	const moving = budgetId !== account.budgetId;
	async function save(work: () => Promise<unknown>, success: string) {
		if (inFlight.current) return;
		inFlight.current = true;
		setPending(true);
		try {
			if (await run(work, success)) close();
		} finally {
			inFlight.current = false;
			setPending(false);
		}
	}
	const dismiss = () => !inFlight.current && close();
	return (
		<Modal title="Account options" onClose={dismiss}>
			<form
				className="account-options"
				onSubmit={(event) => {
					event.preventDefault();
					const name = String(
						new FormData(event.currentTarget).get("name"),
					).trim();
					if (labelError(name)) return;
					void save(
						() =>
							saveOptions({
								id: account._id,
								name,
								revision: account.revision,
								destinationId: moving ? budgetId : undefined,
							}),
						moving
							? `Account moved to ${budgetLabel(budgets.find((x) => x._id === budgetId))}.`
							: "Account settings saved.",
					);
				}}
			>
				<dl className="account-details">
					<div>
						<dt>Bank</dt>
						<dd>{account.institution ?? "Added manually"}</dd>
					</div>
					<div>
						<dt>Type</dt>
						<dd>{sentenceCase(account.type)}</dd>
					</div>
					{account.mask && (
						<div>
							<dt>Account number</dt>
							<dd>Ending in {account.mask}</dd>
						</div>
					)}
				</dl>
				<label htmlFor="account-options-name">
					Account name
					<ValidatedInput
						id="account-options-name"
						name="name"
						defaultValue={account.name}
						validate={labelError}
						required
						maxLength={100}
						disabled={pending}
					/>
				</label>
				<fieldset className="account-options-budget">
					<legend>Budget</legend>
					{account.canMove && budgets.length > 1 ? (
						<div className="budget-choice">
							{budgets.map((budget) => (
								<label key={budget._id}>
									<input
										type="radio"
										name="budget"
										value={budget._id}
										checked={budgetId === budget._id}
										disabled={pending}
										onChange={() => setBudgetId(budget._id)}
									/>
									<span>{budgetLabel(budget)}</span>
								</label>
							))}
						</div>
					) : (
						<p className="muted">
							In {budgetLabel(home)}.{" "}
							{account.canMove
								? "Create a shared budget to move this account."
								: "Only the person who connected this account can move it."}
						</p>
					)}
					{moving && (
						<p className="muted">
							New imports from today go to{" "}
							{budgetLabel(budgets.find((x) => x._id === budgetId))}. Earlier
							transactions stay in {budgetLabel(home)}.
						</p>
					)}
				</fieldset>
				<div className="button-row modal-actions">
					<button
						type="button"
						className="secondary"
						disabled={pending}
						onClick={dismiss}
					>
						Cancel
					</button>
					<button type="submit" disabled={pending}>
						{pending ? "Saving…" : "Save"}
					</button>
				</div>
			</form>
		</Modal>
	);
}
