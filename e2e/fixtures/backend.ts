import { randomUUID } from "node:crypto";
import { getFunctionName } from "convex/server";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import type { MutationCtx } from "../../convex/_generated/server";
import { access } from "../../convex/access";
import * as accounts from "../../convex/accounts";
import { authComponent } from "../../convex/auth";
import * as budgets from "../../convex/budgets";
import * as contributions from "../../convex/contributions";
import * as investments from "../../convex/investments";
import * as personalAllocations from "../../convex/personalAllocations";
import * as projections from "../../convex/projections";
import * as sharing from "../../convex/sharing";
import { Memory } from "./memory";

type Handler = {
	_handler: (ctx: unknown, args: unknown) => Promise<unknown>;
	isAction?: boolean;
};

export type GuideImport = Pick<
	Doc<"transactions">,
	| "description"
	| "amount"
	| "date"
	| "kind"
	| "pending"
	| "splits"
	| "classificationStatus"
>;

// Seed bank rows for guides without running a bank sync or a classification job.
const seedGuideImports = {
	async _handler(
		ctx: MutationCtx,
		args: { accountId: Id<"accounts">; entries: GuideImport[] },
	) {
		const account = await ctx.db.get(args.accountId);
		if (!account) throw new Error("Missing guide account.");
		await access(ctx, account.spaceId);
		for (const entry of args.entries)
			await ctx.db.insert("transactions", {
				...entry,
				spaceId: account.spaceId,
				accountId: account._id,
				source: "plaid",
				note: "",
				removed: false,
				edited: false,
				revision: 0,
			});
	},
};

const handlers = new Map<string, unknown>([
	["fixture:seedGuideImports", seedGuideImports],
	["budgets:home", budgets.home],
	["budgets:setup", budgets.setup],
	["budgets:dashboard", budgets.dashboard],
	["budgets:ensureMonth", budgets.ensureMonth],
	["budgets:savePlan", budgets.savePlan],
	["budgets:funds", budgets.funds],
	["budgets:saveFund", budgets.saveFund],
	["budgets:transactions", budgets.transactions],
	["budgets:saveTransaction", budgets.saveTransaction],
	["budgets:deleteTransaction", budgets.deleteTransaction],
	["budgets:reconcile", budgets.reconcile],
	["accounts:list", accounts.list],
	["budgets:repeatPlan", budgets.repeatPlan],
	["budgets:review", budgets.review],
	["budgets:alerts", budgets.alerts],
	["budgets:readAlert", budgets.readAlert],
	["budgets:reports", budgets.reports],
	["budgets:recurring", budgets.recurring],
	["budgets:setRecurring", budgets.setRecurring],
	["budgets:transactions", budgets.transactions],
	["budgets:categories", budgets.categories],
	["budgets:saveCategory", budgets.saveCategory],
	["budgets:deleteCategory", budgets.deleteCategory],
	["budgets:continueCategoryReplacement", budgets.continueCategoryReplacement],
	["budgets:saveTransaction", budgets.saveTransaction],
	["accounts:list", accounts.list],
	["accounts:everywhere", accounts.everywhere],
	["accounts:connections", accounts.connections],
	["projections:list", projections.list],
	["projections:saveSettings", projections.saveSettings],
	["projections:saveHolding", projections.saveHolding],
	["projections:removeHolding", projections.removeHolding],
	["projections:includeAccount", projections.includeAccount],
	["investments:reserveReturn", investments.reserveReturn],
	["investments:storeReturn", investments.storeReturn],
	["personalAllocations:list", personalAllocations.list],
	["personalAllocations:save", personalAllocations.save],
	["contributions:list", contributions.list],
	["sharing:status", sharing.status],
	["sharing:outgoing", sharing.outgoing],
	["sharing:invite", sharing.invite],
	["sharing:resend", sharing.resend],
	["sharing:storeInvite", sharing.storeInvite],
	["sharing:revoke", sharing.revoke],
	["sharing:preview", sharing.preview],
	["sharing:reviewHash", sharing.reviewHash],
	["sharing:accept", sharing.accept],
	["sharing:acceptHash", sharing.acceptHash],
	["sharing:leave", sharing.leave],
]);
const users = new WeakMap<object, string>();
// Only identity is stubbed. Every request still runs the real access checks.
Object.defineProperty(authComponent, "getAuthUser", {
	value: async (ctx: object) => {
		const actor = users.get(ctx);
		if (!actor) throw new Error("Missing fixture session.");
		return { _id: actor, email: `${actor}@example.test`, name: actor };
	},
});

class Scenario {
	db = new Memory();
	outbox: { token: string }[] = [];
	private queue: Promise<unknown> = Promise.resolve();

	// Serialize requests; internal calls share the same transaction context.
	invoke(actor: string, name: string, args: unknown) {
		const result = this.queue.then(() => this.execute(actor, name, args));
		this.queue = result.catch(() => {});
		return result;
	}

	private async execute(
		actor: string,
		name: string,
		args: unknown,
	): Promise<unknown> {
		const handler = handlers.get(name) as Handler | undefined;
		if (!handler) throw new Error(`Unsupported fixture operation: ${name}`);
		const call = (
			reference: Parameters<typeof getFunctionName>[0],
			args: unknown,
		) => this.execute(actor, getFunctionName(reference), args);
		const continuations: { operation: string; args: unknown }[] = [];
		const ctx = {
			db: this.db,
			runQuery: call,
			runMutation: call,
			scheduler: {
				runAfter: (
					_delay: number,
					reference: Parameters<typeof getFunctionName>[0],
					args: unknown,
				) => {
					const operation = getFunctionName(reference);
					if (operation === "investments:fetchReturn") return;
					if (operation === "budgets:continueCategoryReplacement") {
						continuations.push({ operation, args });
						return;
					}
					// Capture the simulated email; never run its external delivery action.
					if (operation === "sharing:send") {
						this.outbox.push(args as { token: string });
						return;
					}
					throw new Error("External jobs are disabled in browser tests.");
				},
			},
		};
		users.set(ctx, actor);
		const backup = structuredClone(this.db.rows);
		const outbox = [...this.outbox];
		try {
			const result = structuredClone(await handler._handler(ctx, args));
			for (const job of continuations)
				await this.execute(actor, job.operation, job.args);
			return result;
		} catch (error) {
			if (!handler.isAction) {
				this.db.rows = backup;
				this.outbox = outbox;
			}
			throw error;
		}
	}
}

const scenarios = new Map<string, Scenario>();
export async function createScenario(overspending = false) {
	const scenario = new Scenario();
	for (const name of ["Alice", "Bob"])
		await scenario.invoke(name.toLowerCase(), "budgets:setup", {
			name,
			timeZone: "UTC",
		});
	const sharedId = await scenario.db.insert("spaces", {
		name: "Shared",
		type: "shared",
		ownerId: "alice",
		timeZone: "UTC",
	});
	await scenario.db.insert("memberships", {
		spaceId: sharedId,
		userId: "alice",
		active: true,
		joinedAt: Date.now(),
	});
	for (const [order, name] of [
		"Housing",
		"Groceries",
		"Dining out",
		"Entertainment",
		"Transport",
		"Other",
	].entries())
		await scenario.db.insert("categories", {
			spaceId: sharedId,
			name,
			order,
			color: "#90ac75",
			revision: 0,
		});
	// Seed an accepted membership directly; no invitation or email is created.
	await scenario.db.insert("memberships", {
		spaceId: sharedId,
		userId: "bob",
		active: true,
		joinedAt: Date.now(),
	});
	const accountId = await scenario.db.insert("accounts", {
		spaceId: sharedId,
		userId: "alice",
		name: "Checking",
		type: "checking",
		mask: "1234",
		active: true,
		revision: 0,
	});
	if (overspending) {
		const categories = [...scenario.db.rows.values()].filter(
			(row) => row._id.startsWith("categories:") && row.spaceId === sharedId,
		);

		await scenario.invoke("alice", "budgets:savePlan", {
			spaceId: sharedId,
			month: "2099-05",
			expectedIncome: categories.length * 10000,
			savingsTarget: 0,
			limits: categories.map((category) => ({
				categoryId: category._id,
				amount: 10000,
			})),
			revision: 0,
		});
		for (const [name, amount, pending] of [
			["Groceries", 12500, false],
			["Housing", 10000, false],
			["Housing", 5000, true],
		] as const) {
			const category = categories.find((row) => row.name === name);
			if (!category) throw new Error(`Missing fixture category: ${name}`);
			await scenario.db.insert("transactions", {
				spaceId: sharedId,
				accountId,
				description: `${name} purchase`,
				amount,
				date: "2099-05-10",
				kind: "purchase",
				pending,
				source: "manual",
				note: "",
				splits: [{ categoryId: category._id, amount }],
				revision: 0,
			});
		}
	}
	const id = randomUUID();
	scenarios.set(id, scenario);
	return id;
}

export async function createInvitationScenario() {
	const scenario = new Scenario();
	for (const name of ["Alice", "Bob"])
		await scenario.invoke(name.toLowerCase(), "budgets:setup", {
			name,
			timeZone: "UTC",
		});
	const id = randomUUID();
	scenarios.set(id, scenario);
	return id;
}

export function latestInvitation(id: string) {
	return scenarios.get(id)?.outbox.at(-1) ?? null;
}

export function deleteScenario(id: string) {
	scenarios.delete(id);
}

export async function createProjectionScenario() {
	const id = await createScenario();
	const scenario = scenarios.get(id);
	if (!scenario) throw new Error("Missing projection scenario.");
	const space = [...scenario.db.rows.values()].find((x) => x.type === "shared");
	if (!space) throw new Error("Missing projection budget.");
	for (const excluded of [false, true]) {
		const connectionId = await scenario.db.insert("connections", {
			userId: "alice",
			institution: excluded ? "Second Sandbox Bank" : "First Sandbox Bank",
			status: "connected",
		});
		await scenario.db.insert("accounts", {
			spaceId: space._id,
			userId: "alice",
			name: "Plaid Saving",
			type: "savings",
			mask: "1111",
			connectionId,
			projectionCashExcluded: excluded,
			active: true,
			revision: 0,
		});
	}
	const connectionId = await scenario.db.insert("connections", {
		userId: "alice",
		institution: "Plaid Sandbox",
		status: "connected",
	});
	const accountId = await scenario.db.insert("accounts", {
		spaceId: space._id,
		userId: "alice",
		connectionId,
		name: "Plaid 401k",
		type: "401k",
		investment: true,
		balance: 200000,
		currency: "USD",
		active: true,
		revision: 0,
	});
	await scenario.db.insert("holdings", {
		accountId,
		name: "Trp Equity Income",
		type: "mutualFund",
		balance: 100000,
		currency: "USD",
		monthlyContribution: 0,
		excluded: false,
		active: true,
		revision: 0,
	});
	return id;
}

export async function createClassificationScenario() {
	const id = await createScenario();
	const scenario = scenarios.get(id);
	if (!scenario) throw new Error("Missing classification scenario.");
	const space = [...scenario.db.rows.values()].find((x) => x.type === "shared");
	const category = [...scenario.db.rows.values()].find(
		(x) => x.spaceId === space?._id && x.name === "Groceries",
	);
	if (!space || !category) throw new Error("Missing classification budget.");
	const accountId = await scenario.db.insert("accounts", {
		spaceId: space._id,
		userId: "alice",
		name: "Checking",
		type: "checking",
		mask: "1234",
		active: true,
		revision: 0,
	});
	for (const status of ["pending", "review"])
		await scenario.db.insert("transactions", {
			spaceId: space._id,
			accountId,
			description:
				status === "review" ? "Market purchase" : "Awaiting classification",
			amount: 1200,
			date: "2099-05-10",
			pending: false,
			source: "plaid",
			kind: "purchase",
			note: "",
			removed: false,
			edited: false,
			revision: 0,
			classificationStatus: status,
			splits:
				status === "review" ? [{ categoryId: category._id, amount: 1200 }] : [],
		});
	return id;
}

export async function invokeSession(
	session: string,
	name: string,
	args: unknown,
) {
	const [id, actor] = session.split(":");
	const scenario = scenarios.get(id);
	if (!scenario || !["alice", "bob"].includes(actor))
		throw new Error("Invalid fixture session.");
	return scenario.invoke(actor, name, args);
}
