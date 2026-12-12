# DEMOCRITUS - Large Causal Models from LLMs

## Présentation

**DEMOCRITUS** est une application Next.js qui met en œuvre le cadre du même nom pour extraire des connaissances causales d'un grand modèle de langage (Claude) et construire un « grand modèle causal », c'est-à-dire un graphe orienté où les nœuds sont des concepts et les arêtes des relations de cause à effet.

**Fonctionnalités.** À partir d'un sujet racine, un pipeline en quatre étapes déploie un arbre de sous-sujets par parcours en largeur, pose des questions causales sur chacun, y répond par des affirmations, puis en extrait des triplets (sujet, relation, objet) qui forment le graphe. Chaque étape a sa page dédiée pour être relancée ou affinée, et le pipeline complet peut aussi tourner d'un bloc depuis le tableau de bord. Ce run continue pendant la navigation, reste visible depuis l'en-tête et peut être arrêté à tout moment.

Le graphe obtenu s'explore de plusieurs façons :
- en 3D, avec coloration par communautés, détection des cycles et filtres par type de relation ;
- par la recherche des chemins causaux les plus courts entre deux concepts ;
- par la variété relationnelle, où des plongements sémantiques produits par Claude puis affinés par un Transformer géométrique (TensorFlow.js, qui traite arêtes et triangles du complexe simplicial) sont projetés en 3D par UMAP ;
- par les tranches de topos, des sous-graphes causaux par domaine.

Le travail s'enregistre dans des projets (Prisma et SQLite) et s'exporte ou s'importe en JSON ou en CSV.

**Objectifs de conception.**
- **Robustesse face au modèle :** les réponses de Claude sont validées par des schémas zod tolérants, qui écartent les éléments mal formés plutôt que d'échouer.
- **Sécurité de la clé API :** elle est conservée dans un cookie httpOnly, hors de portée des scripts de la page, et protégée contre les requêtes d'autres sites.
- **Intégrité des données :** un run ne mélange jamais ses résultats à des données remplacées en cours de route, et un projet enregistré pendant un run reçoit le run complet à la fin.
- **Analyses bornées et reproductibles :** recherche de chemins plafonnée, détection de communautés déterministe, poids du Transformer initialisés par une graine.
- **Clarté pour l'utilisateur :** erreurs explicites, résultats tronqués signalés, actions concurrentes désactivées pendant un run.

A Next.js implementation of the DEMOCRITUS framework for extracting causal knowledge from Large Language Models and building Large Causal Models (LCMs).

## Overview

DEMOCRITUS extracts structured causal knowledge from LLMs through a multi-stage pipeline, building directed graphs where nodes represent concepts and edges represent causal relations. The framework includes a Geometric Transformer that processes higher-order causal structures (edges and triangles) to refine concept embeddings.

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                     DEMOCRITUS Pipeline                         │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│  ┌──────────┐   ┌──────────┐   ┌──────────┐   ┌──────────┐     │
│  │  Topic   │ → │ Question │ → │Statement │ → │  Triple  │     │
│  │  Graph   │   │Generation│   │Generation│   │Extraction│     │
│  └──────────┘   └──────────┘   └──────────┘   └──────────┘     │
│       ↓                                             ↓           │
│  BFS Expansion                              Causal Graph        │
│  via Claude API                             (Nodes + Edges)     │
│                                                     ↓           │
│                                          ┌──────────────────┐   │
│                                          │    Geometric     │   │
│                                          │   Transformer    │   │
│                                          │  (TensorFlow.js) │   │
│                                          └──────────────────┘   │
│                                                     ↓           │
│                                          ┌──────────────────┐   │
│                                          │  UMAP Projection │   │
│                                          │   (3D Manifold)  │   │
│                                          └──────────────────┘   │
│                                                     ↓           │
│                                          ┌──────────────────┐   │
│                                          │ 3D Visualization │   │
│                                          │(react-force-graph)│  │
│                                          └──────────────────┘   │
└─────────────────────────────────────────────────────────────────┘
```

## Features

### 6 DEMOCRITUS Modules

| Module | Description | Route |
|--------|-------------|-------|
| **Topic Graph** | BFS expansion of topics via LLM | `/topics` |
| **Causal Questions** | Generate causal questions from topics | `/questions` |
| **Causal Statements** | Generate causal statements from questions | `/statements` |
| **Relational Triples** | Extract (Subject, Relation, Object) triples | `/triples` |
| **Relational Manifold** | 3D UMAP visualization of embeddings | `/manifold` |
| **Topos Slices** | Domain-specific causal subgraphs | `/topos` |

### Geometric Transformer

Processes higher-order causal structures using simplicial complexes:

- **0-simplices (vertices)**: Individual concepts
- **1-simplices (edges)**: Causal relations between concepts
- **2-simplices (triangles)**: Triadic causal motifs (A→B→C→A)

Edge and triangle tokens go through multi-head attention and are scattered back
into node embeddings. The model is trained on the graph itself (held-out link
prediction) and its embeddings are used only if they beat the input embeddings;
see [Geometric Transformer refinement](#geometric-transformer-refinement).

### Relation Types

```
causes          → Direct causation
enables         → Prerequisite relationship
prevents        → Inhibitory causation
increases       → Positive modulation
decreases       → Negative modulation
correlates_with → Statistical association
requires        → Dependency
produces        → Output relationship
inhibits        → Suppression
```

## Tech Stack

- **Framework**: Next.js 16 + React 19 + TypeScript
- **Styling**: Tailwind CSS 4
- **LLM**: Claude API via `@anthropic-ai/sdk`
- **Database**: SQLite via Prisma
- **State**: Zustand
- **ML**: TensorFlow.js
- **Visualization**: react-force-graph-3d + Three.js
- **Dimensionality Reduction**: umap-js

## Project Structure

```
causal-llm/
├── app/
│   ├── (dashboard)/          # Main app routes
│   │   ├── manifold/         # 3D UMAP visualization
│   │   ├── topics/           # Topic explorer
│   │   ├── questions/        # Question generation
│   │   ├── statements/       # Statement generation
│   │   ├── triples/          # Triple extraction
│   │   └── topos/            # Domain slices
│   └── api/
│       ├── llm/              # Claude API endpoints
│       └── embeddings/       # Transformer + UMAP
├── components/
│   ├── manifold/             # 3D visualization components
│   ├── graph/                # Graph components
│   └── ui/                   # Base UI components
├── lib/
│   ├── llm/                  # Anthropic client + prompts
│   ├── graph/                # CausalGraph class
│   ├── embeddings/           # Geometric Transformer
│   │   ├── transformer.ts    # TensorFlow.js transformer
│   │   ├── umap.ts           # UMAP wrapper
│   │   └── simplicial/       # Complex builder
│   └── topos/                # Topos slice manager
├── stores/                   # Zustand stores
├── hooks/                    # Custom React hooks
├── types/                    # TypeScript definitions
└── prisma/                   # Database schema
```

## Getting Started

### Prerequisites

- Node.js 20+ (Linux, macOS or Windows)
- Anthropic API key (or enter one per browser in Settings)

### Installation

```bash
# Install dependencies
npm install

# Set up environment variables
cp .env.example .env
# Optionally add a server-side ANTHROPIC_API_KEY to .env

# Generate Prisma client
npx prisma generate

# Create the SQLite database (prisma/dev.db, not versioned)
npx prisma db push

# Run development server
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) to view the application.

## Environment Variables

```env
DATABASE_URL="file:./dev.db"      # relative to prisma/schema.prisma
ANTHROPIC_API_KEY="sk-ant-..."    # optional, used only behind APP_PASSWORD (or under next dev)
APP_PASSWORD="..."                # optional, protects every page and API route (HTTP Basic)
APP_USER="democritus"             # optional, Basic auth user name
EMBEDDING_MODEL="Xenova/all-MiniLM-L6-v2"  # optional, any ONNX feature-extraction model
TRANSFORMERS_CACHE="/path/to/cache"         # optional, where model weights are cached
```

### Access control and API keys

Without `APP_PASSWORD` the app is open: anyone who can reach it can read and
overwrite projects. That is fine on localhost; **set `APP_PASSWORD` before
exposing it** (`proxy.ts` then answers 401 with a Basic auth challenge, and
the browser prompts once; build assets stay public).

The server's `ANTHROPIC_API_KEY` is spent on behalf of whoever calls the LLM
routes, so it is used only when the app is protected by `APP_PASSWORD`, or
under `npm run dev`. Otherwise each user enters their own key in Settings: it
is kept in the browser's localStorage and sent with each request. LLM routes
answer 401 (`missing_api_key` / `invalid_api_key`) when no usable key is
available, and Settings says whether a personal key is required.

This is a single shared password, not user accounts: there is no per-user
data separation.

### Upgrading an existing local database

Concepts and triples are now scoped to their project (they used to be global,
which silently dropped triples already present in another project), and saved
rows keep the frontend IDs in a `clientId` column. An existing `prisma/dev.db`
cannot be migrated in place: export what you need, then recreate it with
`npx prisma db push --force-reset` and re-import.

## Models

Model IDs live in one place, `lib/llm/models.ts`: Claude Opus 5.5 (default),
Sonnet 5.5 and Haiku 5.5. The model and the output budget chosen in Settings
are sent with every LLM request. No temperature is sent: current Claude models
reject sampling parameters. The output budget includes the model's thinking
tokens, so keep it well above the size of the expected JSON answer.

## Concept embeddings

The Manifold page embeds concept labels with a local sentence-embedding model
(`lib/embeddings/text-embedder.ts`, transformers.js on ONNX Runtime):
`all-MiniLM-L6-v2`, 8-bit quantized, mean-pooled and L2-normalized, 384
dimensions. No API key and no per-call cost; labels never leave the server.
The weights (~23 MB) are downloaded from the Hugging Face Hub on first use and
cached (in the OS temp dir on Vercel, or in `TRANSFORMERS_CACHE`).

If the model cannot be loaded, `/api/embeddings/generate` answers 503 and the
page falls back to deterministic placeholder vectors, with a warning banner:
UMAP positions are then not semantic. The Geometric Transformer can still be
trained on top of them, but then it learns from the graph structure alone.

`onnxruntime-node` weighs ~550 MB in `node_modules` (all platforms and CUDA
providers), but `next.config.ts` traces only the Linux x64 CPU runtime: the
embedding route bundle is ~100 MB, under Vercel's 250 MB function limit.

## Geometric Transformer refinement

"Refine Embeddings" (Manifold page) posts the graph and the input (semantic)
embeddings to `/api/embeddings/compute`, which trains a small simplicial
transformer on that graph and reports how well it does:

- **Task**: link prediction. 15% of the linked pairs (at least 2) are held
  out; the model is trained on the rest, with fresh random negatives each
  epoch (never those the evaluation uses), a bilinear scorer and a logistic
  loss. Only train edges and their
  triangles are visible during training.
- **Model**: `H = X·W_in`; one token per edge `[H_s, H_t] + relation embedding`
  and per triangle; pre-norm attention + FFN blocks; tokens are scattered back
  to their nodes (degree-normalized). Defaults: 32 hidden dims, 4 heads, 1
  layer, 30 epochs, seeded (deterministic).
- **Report**: held-out AUC of the trained model against two baselines, the
  cosine of the input embeddings and the same model untrained.
- **Decision**: the refined (32d, L2-normalized) embeddings replace the
  semantic ones only when the trained AUC beats input cosine. Otherwise the
  semantic embeddings are kept and the page says so. Refining again always
  starts from the semantic embeddings; "Back to semantic embeddings" restores
  them.
- **Merge import**: new nodes join with their vectors only if these have the
  dimension and model of those in use (JSON exports carry the model name). A
  refinement does not cover new nodes, so the semantic embeddings come back,
  and the UMAP is recomputed.
- Graphs with fewer than 10 linked pairs answer 422 `too_few_edges`: there is
  nothing to hold out.

Limits: training runs per request on the TensorFlow.js CPU backend (about 2 s
for ~70 edges, ~20 s for ~550 edges; `maxDuration` is 120 s). With few test
links the AUC is noisy, and the page flags reports with fewer than 20.
Refined embeddings encode "linked in this graph", not meaning: neighbourhoods
in the UMAP then reflect causal structure, not semantics.

## Running LLM batches

The auto-run pipeline (`lib/pipeline/runner.ts`) and the batch buttons of the
Topics / Questions / Statements / Triples pages share the same behaviour:

- **Concurrency**: at most *Parallel requests* (Settings, 1-8, default 3) in
  flight at once.
- **Stop / Cancel** aborts the in-flight requests (the routes forward the
  abort to the Anthropic API) and starts no new one; results obtained so far
  are kept.
- **Errors** are shown per item with the route's message (e.g. truncation at
  `max_tokens`); the run goes on without the failed items. An authentication
  error (no key, invalid key) stops the run at once.
- **Retries**: rate limits (429, honouring `Retry-After`), overload (529 is
  answered as 503) and network errors are retried twice with exponential
  backoff, on top of the SDK's own retries. Other failures are not retried.

## Causal queries

Causal queries (causes, effects, ancestors, descendants, root causes, ultimate
effects, paths) follow only the relation types selected in the query panel,
and optionally only edges above a confidence threshold. By default every
relation except `correlates_with` is followed: an association is not a causal
link. Semantics live in `lib/graph/relations.ts`:

| Sign | Relations |
|------|-----------|
| + | causes, enables, requires, produces, increases, triggers, amplifies |
| − | prevents, decreases, inhibits |
| ? | modulates, mediates |
| non-causal | correlates_with |

Each path gets a polarity (the product of its step signs; a step with
conflicting or unsigned relations makes it unknown), and the net effect over
all paths is positive, negative, unknown, or mixed when signed paths disagree.
Every triple is read source → target in the causal direction, `requires`
included (the prerequisite is the source).

## Key Components

### CausalGraph (`lib/graph/CausalGraph.ts`)

Core graph data structure with:
- Adjacency list representation
- Triangle detection for simplicial complex
- Graph metrics (degree, density, clustering)
- Domain-based subgraph extraction

```typescript
const graph = new CausalGraph();
graph.addNode({ id: 'concept-1', label: 'Climate', type: 'concept', domain: 'climate' });
graph.addEdge({ id: 'edge-1', source: 'concept-1', target: 'concept-2', relationType: 'causes' });

const triangles = graph.findTriangles();
const complex = graph.toSimplicialComplex();
```

### GeometricTransformer (`lib/embeddings/transformer.ts`)

TensorFlow.js simplicial transformer, trained per graph on held-out link
prediction:

```typescript
const { embeddings, report } = await trainAndRefine(
  nodeEmbeddings,            // Map<nodeId, number[]>
  graph.getAllEdges(),       // { source, target, relationType }[]
  { epochs: 30, seed: 42 },
  (progress, message) => console.log(`${progress}%: ${message}`)
);
// report.auc = { inputCosine, untrained, trained }; report.improved
```

### SimplicialComplexBuilder (`lib/embeddings/simplicial/complex-builder.ts`)

Computes structural features:
- Edge features: Jaccard coefficient, common neighbors
- Triangle features: transitivity, domain homogeneity
- Graph matrices: adjacency, degree, normalized Laplacian

### Stores

| Store | Purpose |
|-------|---------|
| `graphStore` | Graph nodes, edges, selection, filtering |
| `embeddingStore` | Embeddings, UMAP projections, computation status |
| `pipelineStore` | Pipeline execution state |

## API Endpoints

### LLM Endpoints

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/api/llm/topics` | POST | Expand topics via BFS |
| `/api/llm/questions` | POST | Generate causal questions |
| `/api/llm/statements` | POST | Generate causal statements |
| `/api/llm/triples` | POST | Extract relational triples |

### Embedding Endpoints

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/api/settings/server-key` | GET | Whether the server key can be used (never returns it) |
| `/api/embeddings/generate` | POST | Embed concept labels (local sentence model) |
| `/api/embeddings/compute` | POST | Train the Geometric Transformer on the graph; refined embeddings + AUC report |
| `/api/embeddings/compute` | GET | Get transformer configuration |

## Visualization

The Manifold page (`/manifold`) provides:
- 3D WebGL visualization of the causal graph
- UMAP projection of concept embeddings
- Domain-based coloring
- Relation type filtering
- Interactive node selection
- "Refine Embeddings": trains the Geometric Transformer, applies it only if it beats the semantic embeddings

## Development

```bash
# Type check
npm run typecheck

# Lint
npm run lint

# Tests (Vitest; route tests run against a throwaway prisma/test.db)
npm test

# Also run the real embedding model test (downloads ~23 MB on first run)
RUN_MODEL_TESTS=1 npm test

# Build for production
npm run build

# Start production server
npm start
```

## References

- DEMOCRITUS: Large Causal Models from LLMs
- Simplicial Neural Networks
- UMAP: Uniform Manifold Approximation and Projection

## License

MIT
