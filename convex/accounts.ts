import { ConvexError, v } from "convex/values";
import { assertRevision } from "../src/domain/budget";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { mutation, query } from "./_generated/server";
import { access, type DbCtx, label, user } from "./access";
export const list = query({
	args: { spaceId: v.id("spaces") },
	handler: async (ctx, args) => {
		const { current, space } = await access(ctx, args.spaceId);
		return budgetAccounts(ctx, current._id, space);
	},
});
/**
 * Every account in each budget the user belongs to, tagged with its budget.
 * An account moved to another budget is listed only where it is now.
 */
export const everywhere = query({
	args: {},
	handler: async (ctx) => {
		const current = await user(ctx);
		const memberships = await ctx.db
			.query("memberships")
			.withIndex("by_user", (q) => q.eq("userId", current._id))
			.collect();
		const rows = [];
		for (const membership of memberships) {
			if (!membership.active) continue;
			const space = await ctx.db.get(membership.spaceId);
			if (!space) continue;
			for (const row of await budgetAccounts(ctx, current._id, space))
				rows.push({ ...row, budgetId: space._id });
		}
		const placed = new Set(rows.filter((r) => r.active).map((r) => r._id));
		return rows.filter((r) => r.active || !placed.has(r._id));
	},
});
async function budgetAccounts(
	ctx: DbCtx,
	currentId: string,
	space: Doc<"spaces">,
) {
	const accounts = await ctx.db
		.query("accounts")
		.withIndex("by_space", (q) => q.eq("spaceId", space._id))
		.collect();
	// Only an account owner can move it into a budget they belong to. Include
	// former members for historical labels, and require an actual transaction.
	const owners =
		space.type === "private"
			? [space.ownerId]
			: (
					await ctx.db
						.query("memberships")
						.withIndex("by_space", (q) => q.eq("spaceId", space._id))
						.collect()
				).map((member) => member.userId);
	const historical = [];
	for (const owner of new Set(owners)) {
		const owned = await ctx.db
			.query("accounts")
			.withIndex("by_user", (q) => q.eq("userId", owner))
			.collect();
		for (const account of owned) {
			if (account.spaceId === space._id) continue;
			const first = await ctx.db
				.query("transactions")
				.withIndex("by_space_account_date", (q) =>
					q.eq("spaceId", space._id).eq("accountId", account._id),
				)
				.first();
			if (first) historical.push({ account, first });
		}
	}
	historical.sort(
		(a, b) =>
			a.first.date.localeCompare(b.first.date) ||
			a.first._creationTime - b.first._creationTime,
	);
	accounts.push(...historical.map(({ account }) => account));
	// Show the bank's name so people can recognize an account they renamed.
	const banks = new Map<Id<"connections">, string>();
	for (const id of new Set(accounts.map((a) => a.connectionId))) {
		if (!id) continue;
		const connection = await ctx.db.get(id);
		if (connection) banks.set(id, connection.institution);
	}
	return accounts.map((a) => ({
		_id: a._id,
		name: a.name,
		type: a.type,
		investment: a.investment ?? false,
		mask: a.mask,
		institution: a.connectionId ? (banks.get(a.connectionId) ?? null) : null,
		active: a.active && a.spaceId === space._id,
		revision: a.revision,
		canMove: a.userId === currentId && a.spaceId === space._id,
	}));
}
export const connections = query({
	args: {},
	handler: async (ctx) => {
		const current = await user(ctx);
		const rows = await ctx.db
			.query("connections")
			.withIndex("by_user", (q) => q.eq("userId", current._id))
			.collect();
		return rows.map((x) => ({
			_id: x._id,
			institution: x.institution,
			status: x.status,
			lastSync: x.lastSync,
			error: x.error,
		}));
	},
});
export const rename = mutation({
	args: { id: v.id("accounts"), name: v.string(), revision: v.number() },
	handler: async (ctx, args) => {
		const account = await ctx.db.get(args.id);
		if (!account)
			throw new ConvexError(
				"This account no longer exists. It may have been disconnected in another tab.",
			);
		await access(ctx, account.spaceId);
		assertRevision(account.revision, args.revision);
		await ctx.db.patch(args.id, {
			name: label(args.name),
			revision: account.revision + 1,
		});
	},
});

export const move = mutation({
	args: {
		id: v.id("accounts"),
		destinationId: v.id("spaces"),
		revision: v.number(),
	},
	handler: async (ctx, args) => {
		const current = await user(ctx);
		const account = await ctx.db.get(args.id);
		if (!account || account.userId !== current._id)
			throw new ConvexError("Only the connecting user can move this account.");
		await access(ctx, account.spaceId);
		await access(ctx, args.destinationId);
		assertRevision(account.revision, args.revision);
		if (account.spaceId === args.destinationId)
			throw new ConvexError("This account is already in that budget.");
		await ctx.db.patch(account._id, {
			...(await assignmentChange(ctx, account, args.destinationId)),
			revision: account.revision + 1,
		});
		// Existing transaction assignments stay unchanged, including all private history.
	},
});

// Build the assignment patch before writing so a combined save is atomic.
async function assignmentChange(
	ctx: MutationCtx,
	account: Doc<"accounts">,
	destinationId: Id<"spaces">,
) {
	const { space: destination } = await access(ctx, destinationId);
	const parts = new Intl.DateTimeFormat("en-CA", {
		timeZone: destination.timeZone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).formatToParts(new Date());
	const date = `${parts.find((x) => x.type === "year")!.value}-${parts.find((x) => x.type === "month")!.value}-${parts.find((x) => x.type === "day")!.value}`;
	const assignments = account.assignments ?? [
		{ spaceId: account.spaceId, startsOn: "0000-01-01" },
	];
	return {
		spaceId: destinationId,
		assignments: [...assignments, { spaceId: destinationId, startsOn: date }],
	};
}

export const saveOptions = mutation({
	args: {
		id: v.id("accounts"),
		name: v.string(),
		destinationId: v.optional(v.id("spaces")),
		revision: v.number(),
	},
	handler: async (ctx, args) => {
		const account = await ctx.db.get(args.id);
		if (!account)
			throw new ConvexError(
				"This account no longer exists. It may have been disconnected in another tab.",
			);
		await access(ctx, account.spaceId);
		assertRevision(account.revision, args.revision);
		const name = label(args.name);
		let assignment: Partial<Pick<Doc<"accounts">, "spaceId" | "assignments">> =
			{};
		if (args.destinationId && args.destinationId !== account.spaceId) {
			const current = await user(ctx);
			if (account.userId !== current._id)
				throw new ConvexError(
					"Only the connecting user can move this account.",
				);
			assignment = await assignmentChange(ctx, account, args.destinationId);
		}
		await ctx.db.patch(account._id, {
			...assignment,
			name,
			revision: account.revision + 1,
		});
	},
});
