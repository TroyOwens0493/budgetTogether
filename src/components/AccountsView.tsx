import { useAction, useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { connectionStatus } from "../domain/bank-connection";
import { AccountOptions, budgetLabel } from "./AccountOptions";
import { ContributionsView } from "./ContributionsView";
import { SharingInvites } from "./SharingInvites";
import { ConfirmModal, Modal } from "./ui";
import { usePlaidConnection } from "./usePlaidConnection";
import type { ViewProps } from "./view-types";
export function AccountsView({
	spaceId,
	month,
	active,
	run,
	home,
	fundedByShared,
}: ViewProps & {
	home: FunctionReturnType<typeof api.budgets.home>;
	fundedByShared: boolean;
}) {
	const everywhere = useQuery(api.accounts.everywhere, {});
	const connections = useQuery(api.accounts.connections, {});
	const sync = useAction(api.bank.sync);
	const disconnect = useAction(api.bank.disconnect);
	const leave = useMutation(api.sharing.leave);
	const [reviewing, setReviewing] = useState<Id<"connections"> | null>(null);
	const plaid = usePlaidConnection(run, setReviewing);
	const [leaving, setLeaving] = useState<Id<"spaces"> | null>(null);
	const [editingAccount, setEditingAccount] = useState<Id<"accounts"> | null>(
		null,
	);
	const [disconnecting, setDisconnecting] = useState<Id<"connections"> | null>(
		null,
	);
	const space = home.spaces.find((x) => x._id === spaceId)!;
	// The selected budget's accounts come first, then the other budget's.
	const accounts = everywhere && [
		...everywhere.filter((a) => a.budgetId === spaceId),
		...everywhere.filter((a) => a.budgetId !== spaceId),
	];
	const budgetOf = (a: { budgetId: Id<"spaces"> }) =>
		budgetLabel(home.spaces.find((x) => x._id === a.budgetId));
	const selectedAccount = accounts?.find(
		(a) => a.active && a._id === editingAccount,
	);
	const hasSharedBudget = home.spaces.some(
		(x) => x.type === "shared" && x.active,
	);

	return (
		<>
			{reviewing && (
				<AccountReview
					key={reviewing}
					id={reviewing}
					run={run}
					close={() => setReviewing(null)}
				/>
			)}
			<div className="page-actions">
				<div className="button-row">
					<button
						type="button"
						disabled={!active || plaid.busy}
						onClick={() => void plaid.connect()}
					>
						Connect a bank
					</button>
				</div>
			</div>
			<section className="panel">
				<h2>Your accounts</h2>
				<p className="muted accounts-note">
					Accounts from all your budgets. Each one shows the budget it belongs
					to.
				</p>
				<div className="accounts-grid">
					{accounts?.map((a) => (
						<article
							className="budget-account-card"
							key={`${a.budgetId}:${a._id}`}
						>
							<div>
								<strong>{a.name}</strong>
								<small
									className={`account-budget ${budgetOf(a).toLowerCase()}`}
								>
									{a.active ? "In" : "Earlier records in"} {budgetOf(a)}
								</small>
							</div>
							{a.active && (
								<button
									type="button"
									className="secondary options-button account-options-button"
									disabled={!active}
									aria-label={`Options for ${a.name}`}
									aria-haspopup="dialog"
									onClick={() => setEditingAccount(a._id)}
								>
									<SlidersHorizontal size={14} aria-hidden="true" />
									Options
								</button>
							)}
						</article>
					))}
				</div>
				{accounts?.length === 0 && (
					<p className="empty-state">
						No accounts yet. Connect a bank to import transactions
						automatically.
					</p>
				)}
			</section>
			<section className="panel">
				<h2>Your bank connections</h2>
				{connections?.map((c) => {
					const state = connectionStatus(c.status, c.error);
					return (
						<div className="connection-row" key={c._id}>
							<div>
								<strong>{c.institution}</strong>
								<small>
									{state.label} · Last successful import:{" "}
									{c.lastSync
										? new Date(c.lastSync).toLocaleString()
										: "Not yet"}
								</small>
								{state.problem && <p className="over">{state.problem}</p>}
							</div>
							<div className="button-row">
								{c.status === "review" && (
									<button type="button" onClick={() => setReviewing(c._id)}>
										Review accounts
									</button>
								)}
								<button
									type="button"
									className="secondary"
									disabled={
										plaid.busy ||
										["disconnected", "review", "discarding"].includes(c.status)
									}
									onClick={() =>
										run(
											() => sync({ id: c._id }),
											"Sync requested. Check the connection status below.",
										)
									}
								>
									Sync
								</button>
								<button
									type="button"
									className="secondary"
									disabled={
										plaid.busy ||
										["disconnected", "review", "discarding"].includes(c.status)
									}
									onClick={() => void plaid.connect(c._id)}
								>
									Reconnect
								</button>
								<button
									type="button"
									className="text-button"
									disabled={c.status === "disconnected"}
									onClick={() => setDisconnecting(c._id)}
								>
									Disconnect
								</button>
							</div>
						</div>
					);
				})}
				{connections?.length === 0 && <p>No bank connections yet.</p>}
			</section>
			{space.type === "private" && !hasSharedBudget && (
				<SharingInvites email={home.user.email} run={run} />
			)}
			{space.type === "shared" && (
				<button
					type="button"
					className="danger leave-shared-budget"
					onClick={() => setLeaving(spaceId)}
				>
					Leave shared budget
				</button>
			)}
			{space.type === "private" && fundedByShared && (
				<section className="panel">
					<h2>Personal funding</h2>
					<p>Assign personal funding from the shared monthly budget.</p>
				</section>
			)}
			{space.type === "private" &&
				home.spaces
					.filter((x) => x.type === "shared")
					.map((x) => (
						<ContributionsView
							key={`${x._id}:${month}`}
							privateId={spaceId}
							sharedId={x._id}
							month={month}
							run={run}
						/>
					))}
			{selectedAccount && (
				<AccountOptions
					key={selectedAccount._id}
					account={selectedAccount}
					budgets={home.spaces.filter((x) => x.active)}
					run={run}
					close={() => setEditingAccount(null)}
				/>
			)}
			{disconnecting && (
				<ConfirmModal
					title="Disconnect bank"
					confirmLabel="Disconnect bank"
					onClose={() => setDisconnecting(null)}
					onConfirm={() =>
						run(
							() => disconnect({ id: disconnecting }),
							"Disconnected. History retained.",
						)
					}
				>
					<p>Disconnect this bank? Imported history will be kept.</p>
				</ConfirmModal>
			)}
			{leaving && (
				<ConfirmModal
					title="Leave shared budget"
					confirmLabel="Leave and delete shared budget"
					onClose={() => setLeaving(null)}
					onConfirm={() =>
						run(
							() => leave({ spaceId: leaving }),
							"Shared budget deleted for both people.",
						)
					}
				>
					<p>
						Leaving permanently deletes this shared budget and all its records
						for both people. This cannot be undone. Each person's accounts
						return to their private budget. Private records and bank connections
						are kept.
					</p>
				</ConfirmModal>
			)}
		</>
	);
}

export function AccountReview({
	id,
	run,
	close,
}: {
	id: Id<"connections">;
	run: ViewProps["run"];
	close: () => void;
}) {
	const accounts = useQuery(api.bank.review, { id });
	const confirm = useMutation(api.bank.confirmAccounts);
	const [decisions, setDecisions] = useState<Record<string, string>>({});
	if (accounts === undefined || accounts === null) return null;
	return (
		<Modal title="Check possible duplicate accounts" onClose={close}>
			<p>
				No account data will import until you complete this check. A match uses
				the bank, account type, and last four digits of an account connected by
				you or your partner.
			</p>
			<form
				onSubmit={(e) => {
					e.preventDefault();
					void run(async () => {
						await confirm({
							id,
							decisions: Object.entries(decisions).map(
								([accountId, value]) => ({
									accountId,
									sameAccount: value === "same",
								}),
							),
						});
						close();
					}, "Account review saved.");
				}}
			>
				{accounts
					.filter((a) => a.possibleDuplicate)
					.map((a) => (
						<label key={a.accountId}>
							{a.name} · {a.type} · {a.mask}
							<select
								required
								value={decisions[a.accountId] ?? ""}
								onChange={(e) =>
									setDecisions({ ...decisions, [a.accountId]: e.target.value })
								}
							>
								<option value="">Is this an account already connected?</option>
								<option value="same">
									Same account — keep the existing connection
								</option>
								<option value="different">
									Different account — import this account
								</option>
							</select>
						</label>
					))}
				<p>Other selected accounts will import with this connection.</p>
				<button type="submit">Confirm accounts</button>
			</form>
		</Modal>
	);
}
