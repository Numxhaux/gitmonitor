# GitHub Monitor data relationships

## Ownership and identity rules

1. A **Monitor user** is an application account. Its email/password authenticate
   that account.
2. A Monitor user may link one GitHub account. The linked account's `githubId`,
   profile fields, and OAuth token are stored on that Monitor user's `User`
   document. `githubId` is optional and unique when present, so one GitHub
   account cannot be linked to multiple Monitor users.
3. A **GitHub actor** is the GitHub identity that performed a webhook action.
   Actors are stored in the separate `GitHubActor` collection and need no
   Monitor email, password, or linked account. An actor can be a collaborator,
   bot, or any other GitHub sender. It is never treated as the Monitor user who
   owns the monitored repository.
4. A **Repository** belongs to the Monitor user who explicitly connected it.
   `Repository.userId` references that Monitor user's `_id`; it does not point
   to the repository's GitHub owner or the latest webhook sender. The current
   schema allows one Monitor user per GitHub repository and many repositories
   per Monitor user.
5. An **Event** belongs to a repository through `repositoryId`. Its optional
   `actorId` references a `GitHubActor`, not a Monitor `User`. Repository
   ownership is determined through `Event.repositoryId -> Repository.userId`.

A linked GitHub account and a webhook actor may represent the same real-world
GitHub account, but they serve different roles and are stored separately.
Matching GitHub IDs can correlate those identities; it must not be used to
assign repository ownership.

## Model outline

### Monitor user (`users`)

Includes `_id`, required application `username` and `email`, optional password,
and optional linked GitHub account fields (`githubId`, `githubUsername`,
`githubEmail`, `githubAccessToken`, `avatarUrl`, and `profileUrl`). Password
and access token are excluded from normal query selection.

### GitHub actor (`githubactors`)

Includes `_id`, required unique GitHub `githubId`, and optional `username`,
`avatarUrl`, and `profileUrl`. It has no application email or password.

### Repository (`repositories`)

Includes `_id`, unique GitHub `githubId`, required `userId` referring to the
Monitor user who connected it, repository metadata, GitHub owner metadata, and
timestamps. Branch history sync status and progress are stored on this
document.

### Branch (`branches`)

Each current GitHub branch is stored with its repository reference, name,
protection status, current head commit, latest observed creation metadata,
commit/contributor counts, webhook activity totals, and last sync time. Branches
are unique per `(repositoryId, name)`. GitHub does not expose original creation
metadata for existing branches; creator and date are populated only when a
branch-creation webhook has been observed. Webhook event counts only reflect
events stored since monitoring began.

### Branch commit (`branchcommits`)

The paginated commit history sync stores each commit's SHA, branch and
repository references, message, author/committer identity and dates, and GitHub
URL. Records are unique per `(repositoryId, branchName, sha)` so the same commit
can be associated with multiple branches.

### Event (`events`)

Includes `_id`, unique webhook `deliveryId`, `eventType`, required
`repositoryId`, optional `actorId`, event-specific normalized fields, processing
status, and timestamps.

### Push commit (`commits`)

Each commit included in a push is stored with its SHA, `repositoryId`,
`eventId`, message, tree SHA, commit timestamp, GitHub URL, changed-file lists,
and optional author/committer names and usernames. Email addresses are not
stored. The actor who triggered the push remains on the Event; commit author
metadata is a snapshot and is not assumed to be the webhook actor or a linked
Monitor user.

Commits are unique per `(eventId, sha)`, not globally by SHA. A commit may
appear in more than one push event or repository, and each event should retain
its own association.

## Webhook processing ownership invariant

- The webhook payload's repository ID must match a repository already connected
  by a Monitor user.
- Event handlers must look up that existing repository and preserve its
  `userId`; they must not create a repository or assign its owner using
  `payload.sender`.
- The sender is upserted in `GitHubActor` by GitHub ID and referenced from the
  event. If sender identity is absent, `actorId` remains unset.
- Push commit snapshots are upserted by `(eventId, sha)`; an event is marked
  processed only after all of its commits have been saved. Retrying a delivery
  repairs an incomplete commit save without duplicating commit rows.
- Unknown or unowned repositories are ignored. Repository onboarding must
  create the repository record with `userId` from the authenticated Monitor
  user before its webhook events can be stored.

The current event handlers enforce these rules. The repository connection
workflow still needs to create owned repository records before webhooks can be
persisted.

## Commit index migration

The previous Commit schema used a globally unique `sha` index and optional
`eventId`. Before deploying this schema against a database containing old
Commit documents, back up and migrate those records, then replace the old
`sha_1` unique index with the unique `(eventId, sha)` index. Do not remove
existing indexes on a live database without validating the migration first.
