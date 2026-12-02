// SPDX-License-Identifier: AGPL-3.0-only
// Capture fictive d'un petit dépôt « atelier » (générée une fois avec server/git-review.js), pour le mode démo.
export default {
 "state": {
  "repo": true,
  "top": "/home/demo/atelier",
  "branch": "feat/remises",
  "base": "main",
  "upstream": null,
  "head": "d9434a9b1cdfea7bd2b7142b80136e5c77820e16",
  "onBase": false,
  "ahead": 1,
  "behind": 0,
  "dirty": 4,
  "remote": null
 },
 "diff": {
  "turn": {
   "repo": true,
   "top": "/home/demo/atelier",
   "branch": "feat/remises",
   "base": "main",
   "upstream": null,
   "head": "d9434a9b1cdfea7bd2b7142b80136e5c77820e16",
   "onBase": false,
   "ahead": 1,
   "behind": 0,
   "dirty": 4,
   "remote": null,
   "source": "turn",
   "ref": "01795682990510",
   "turn": {
    "index": 2,
    "id": "01795682990510",
    "ref": "refs/noyau/turns/demo/01795682990510",
    "commit": "f72202231371c30b7e918475c3178f0a50427a56",
    "at": "2026-11-26T08:49:50.510Z",
    "prompt": "Ajoute des tests pour les remises",
    "last": true,
    "all": false
   },
   "turns": [
    {
     "index": 1,
     "id": "01795682990383",
     "at": "2026-11-26T08:49:50.383Z",
     "prompt": "Ajoute un code promo au panier et affiche la remise au paiement"
    },
    {
     "index": 2,
     "id": "01795682990510",
     "at": "2026-11-26T08:49:50.510Z",
     "prompt": "Ajoute des tests pour les remises"
    }
   ],
   "files": [
    {
     "path": "package-lock.json",
     "added": 5,
     "removed": 0,
     "status": "added",
     "oldPath": null,
     "patch": "diff --git a/package-lock.json b/package-lock.json\nnew file mode 100644\nindex 0000000..b2977ec\n--- /dev/null\n+++ b/package-lock.json\n@@ -0,0 +1,5 @@\n+{\n+  \"name\": \"atelier\",\n+  \"lockfileVersion\": 3,\n+  \"packages\": {}\n+}\n"
    },
    {
     "path": "test/discount.test.js",
     "added": 5,
     "removed": 0,
     "status": "added",
     "oldPath": null,
     "patch": "diff --git a/test/discount.test.js b/test/discount.test.js\nnew file mode 100644\nindex 0000000..d48b405\n--- /dev/null\n+++ b/test/discount.test.js\n@@ -0,0 +1,5 @@\n+import assert from \"node:assert/strict\";\n+import { applyCode } from \"../src/discount.js\";\n+\n+assert.equal(applyCode(100, \"bienvenue\"), 90);\n+assert.equal(applyCode(100, \"inconnu\"), 100);\n"
    }
   ],
   "truncated": false,
   "excluded": []
  },
  "turnFirst": {
   "repo": true,
   "top": "/home/demo/atelier",
   "branch": "feat/remises",
   "base": "main",
   "upstream": null,
   "head": "d9434a9b1cdfea7bd2b7142b80136e5c77820e16",
   "onBase": false,
   "ahead": 1,
   "behind": 0,
   "dirty": 4,
   "remote": null,
   "source": "turn",
   "ref": "01795682990383",
   "turn": {
    "index": 1,
    "id": "01795682990383",
    "ref": "refs/noyau/turns/demo/01795682990383",
    "commit": "cf3f325b71832113ae1764cc7ebc52ea8d9941aa",
    "at": "2026-11-26T08:49:50.383Z",
    "prompt": "Ajoute un code promo au panier et affiche la remise au paiement",
    "last": false,
    "all": false
   },
   "turns": [
    {
     "index": 1,
     "id": "01795682990383",
     "at": "2026-11-26T08:49:50.383Z",
     "prompt": "Ajoute un code promo au panier et affiche la remise au paiement"
    },
    {
     "index": 2,
     "id": "01795682990510",
     "at": "2026-11-26T08:49:50.510Z",
     "prompt": "Ajoute des tests pour les remises"
    }
   ],
   "files": [
    {
     "path": "src/cart.js",
     "added": 8,
     "removed": 7,
     "status": "modified",
     "oldPath": null,
     "patch": "diff --git a/src/cart.js b/src/cart.js\nindex acfd382..4751517 100644\n--- a/src/cart.js\n+++ b/src/cart.js\n@@ -1,13 +1,14 @@\n // Panier\n-export function total(items) {\n-  let sum = 0;\n-  for (const item of items) {\n-    sum += item.price * item.qty;\n-  }\n-  return sum;\n+import { applyCode } from \"./discount.js\";\n+\n+export function total(items, code = null) {\n+  const sum = items.reduce((acc, item) => acc + item.price * item.qty, 0);\n+  return code ? applyCode(sum, code) : sum;\n }\n \n export function addItem(cart, item) {\n-  cart.push(item);\n+  const existing = cart.find((line) => line.id === item.id);\n+  if (existing) existing.qty += item.qty;\n+  else cart.push(item);\n   return cart;\n }\n"
    },
    {
     "path": "src/ui/checkout.jsx",
     "added": 5,
     "removed": 1,
     "status": "modified",
     "oldPath": null,
     "patch": "diff --git a/src/ui/checkout.jsx b/src/ui/checkout.jsx\nindex 7d67861..0e9f144 100644\n--- a/src/ui/checkout.jsx\n+++ b/src/ui/checkout.jsx\n@@ -1,8 +1,12 @@\n+import { useState } from \"react\";\n import { total } from \"../cart.js\";\n \n export function Checkout({ items }) {\n+  const [code, setCode] = useState(\"\");\n+  const sum = total(items, code);\n   return <section className=\"checkout\">\n     <h2>Paiement</h2>\n-    <p>Total : {total(items)} €</p>\n+    <label>Code promo <input value={code} onChange={(e) => setCode(e.target.value)}/></label>\n+    <p>Total : {sum} €</p>\n   </section>;\n }\n"
    }
   ],
   "truncated": false,
   "excluded": []
  },
  "all": {
   "repo": true,
   "top": "/home/demo/atelier",
   "branch": "feat/remises",
   "base": "main",
   "upstream": null,
   "head": "d9434a9b1cdfea7bd2b7142b80136e5c77820e16",
   "onBase": false,
   "ahead": 1,
   "behind": 0,
   "dirty": 4,
   "remote": null,
   "source": "turn",
   "ref": "all",
   "turn": {
    "index": 1,
    "id": "01795682990383",
    "ref": "refs/noyau/turns/demo/01795682990383",
    "commit": "cf3f325b71832113ae1764cc7ebc52ea8d9941aa",
    "at": "2026-11-26T08:49:50.383Z",
    "prompt": "Ajoute un code promo au panier et affiche la remise au paiement",
    "last": true,
    "all": true
   },
   "turns": [
    {
     "index": 1,
     "id": "01795682990383",
     "at": "2026-11-26T08:49:50.383Z",
     "prompt": "Ajoute un code promo au panier et affiche la remise au paiement"
    },
    {
     "index": 2,
     "id": "01795682990510",
     "at": "2026-11-26T08:49:50.510Z",
     "prompt": "Ajoute des tests pour les remises"
    }
   ],
   "files": [
    {
     "path": "package-lock.json",
     "added": 5,
     "removed": 0,
     "status": "added",
     "oldPath": null,
     "patch": "diff --git a/package-lock.json b/package-lock.json\nnew file mode 100644\nindex 0000000..b2977ec\n--- /dev/null\n+++ b/package-lock.json\n@@ -0,0 +1,5 @@\n+{\n+  \"name\": \"atelier\",\n+  \"lockfileVersion\": 3,\n+  \"packages\": {}\n+}\n"
    },
    {
     "path": "src/cart.js",
     "added": 8,
     "removed": 7,
     "status": "modified",
     "oldPath": null,
     "patch": "diff --git a/src/cart.js b/src/cart.js\nindex acfd382..4751517 100644\n--- a/src/cart.js\n+++ b/src/cart.js\n@@ -1,13 +1,14 @@\n // Panier\n-export function total(items) {\n-  let sum = 0;\n-  for (const item of items) {\n-    sum += item.price * item.qty;\n-  }\n-  return sum;\n+import { applyCode } from \"./discount.js\";\n+\n+export function total(items, code = null) {\n+  const sum = items.reduce((acc, item) => acc + item.price * item.qty, 0);\n+  return code ? applyCode(sum, code) : sum;\n }\n \n export function addItem(cart, item) {\n-  cart.push(item);\n+  const existing = cart.find((line) => line.id === item.id);\n+  if (existing) existing.qty += item.qty;\n+  else cart.push(item);\n   return cart;\n }\n"
    },
    {
     "path": "src/ui/checkout.jsx",
     "added": 5,
     "removed": 1,
     "status": "modified",
     "oldPath": null,
     "patch": "diff --git a/src/ui/checkout.jsx b/src/ui/checkout.jsx\nindex 7d67861..0e9f144 100644\n--- a/src/ui/checkout.jsx\n+++ b/src/ui/checkout.jsx\n@@ -1,8 +1,12 @@\n+import { useState } from \"react\";\n import { total } from \"../cart.js\";\n \n export function Checkout({ items }) {\n+  const [code, setCode] = useState(\"\");\n+  const sum = total(items, code);\n   return <section className=\"checkout\">\n     <h2>Paiement</h2>\n-    <p>Total : {total(items)} €</p>\n+    <label>Code promo <input value={code} onChange={(e) => setCode(e.target.value)}/></label>\n+    <p>Total : {sum} €</p>\n   </section>;\n }\n"
    },
    {
     "path": "test/discount.test.js",
     "added": 5,
     "removed": 0,
     "status": "added",
     "oldPath": null,
     "patch": "diff --git a/test/discount.test.js b/test/discount.test.js\nnew file mode 100644\nindex 0000000..d48b405\n--- /dev/null\n+++ b/test/discount.test.js\n@@ -0,0 +1,5 @@\n+import assert from \"node:assert/strict\";\n+import { applyCode } from \"../src/discount.js\";\n+\n+assert.equal(applyCode(100, \"bienvenue\"), 90);\n+assert.equal(applyCode(100, \"inconnu\"), 100);\n"
    }
   ],
   "truncated": false,
   "excluded": []
  },
  "uncommitted": {
   "repo": true,
   "top": "/home/demo/atelier",
   "branch": "feat/remises",
   "base": "main",
   "upstream": null,
   "head": "d9434a9b1cdfea7bd2b7142b80136e5c77820e16",
   "onBase": false,
   "ahead": 1,
   "behind": 0,
   "dirty": 4,
   "remote": null,
   "source": "uncommitted",
   "files": [
    {
     "path": "package-lock.json",
     "added": 5,
     "removed": 0,
     "status": "added",
     "oldPath": null,
     "patch": "diff --git a/package-lock.json b/package-lock.json\nnew file mode 100644\nindex 0000000..b2977ec\n--- /dev/null\n+++ b/package-lock.json\n@@ -0,0 +1,5 @@\n+{\n+  \"name\": \"atelier\",\n+  \"lockfileVersion\": 3,\n+  \"packages\": {}\n+}\n"
    },
    {
     "path": "src/cart.js",
     "added": 8,
     "removed": 7,
     "status": "modified",
     "oldPath": null,
     "patch": "diff --git a/src/cart.js b/src/cart.js\nindex acfd382..4751517 100644\n--- a/src/cart.js\n+++ b/src/cart.js\n@@ -1,13 +1,14 @@\n // Panier\n-export function total(items) {\n-  let sum = 0;\n-  for (const item of items) {\n-    sum += item.price * item.qty;\n-  }\n-  return sum;\n+import { applyCode } from \"./discount.js\";\n+\n+export function total(items, code = null) {\n+  const sum = items.reduce((acc, item) => acc + item.price * item.qty, 0);\n+  return code ? applyCode(sum, code) : sum;\n }\n \n export function addItem(cart, item) {\n-  cart.push(item);\n+  const existing = cart.find((line) => line.id === item.id);\n+  if (existing) existing.qty += item.qty;\n+  else cart.push(item);\n   return cart;\n }\n"
    },
    {
     "path": "src/ui/checkout.jsx",
     "added": 5,
     "removed": 1,
     "status": "modified",
     "oldPath": null,
     "patch": "diff --git a/src/ui/checkout.jsx b/src/ui/checkout.jsx\nindex 7d67861..0e9f144 100644\n--- a/src/ui/checkout.jsx\n+++ b/src/ui/checkout.jsx\n@@ -1,8 +1,12 @@\n+import { useState } from \"react\";\n import { total } from \"../cart.js\";\n \n export function Checkout({ items }) {\n+  const [code, setCode] = useState(\"\");\n+  const sum = total(items, code);\n   return <section className=\"checkout\">\n     <h2>Paiement</h2>\n-    <p>Total : {total(items)} €</p>\n+    <label>Code promo <input value={code} onChange={(e) => setCode(e.target.value)}/></label>\n+    <p>Total : {sum} €</p>\n   </section>;\n }\n"
    },
    {
     "path": "test/discount.test.js",
     "added": 5,
     "removed": 0,
     "status": "added",
     "oldPath": null,
     "patch": "diff --git a/test/discount.test.js b/test/discount.test.js\nnew file mode 100644\nindex 0000000..d48b405\n--- /dev/null\n+++ b/test/discount.test.js\n@@ -0,0 +1,5 @@\n+import assert from \"node:assert/strict\";\n+import { applyCode } from \"../src/discount.js\";\n+\n+assert.equal(applyCode(100, \"bienvenue\"), 90);\n+assert.equal(applyCode(100, \"inconnu\"), 100);\n"
    }
   ],
   "truncated": false,
   "excluded": []
  },
  "base": {
   "repo": true,
   "top": "/home/demo/atelier",
   "branch": "feat/remises",
   "base": "main",
   "upstream": null,
   "head": "d9434a9b1cdfea7bd2b7142b80136e5c77820e16",
   "onBase": false,
   "ahead": 1,
   "behind": 0,
   "dirty": 4,
   "remote": null,
   "source": "base",
   "from": "d4cf30212691ff324f3ebe6cf0dd7b7bb81f282a",
   "files": [
    {
     "path": "package-lock.json",
     "added": 5,
     "removed": 0,
     "status": "added",
     "oldPath": null,
     "patch": "diff --git a/package-lock.json b/package-lock.json\nnew file mode 100644\nindex 0000000..b2977ec\n--- /dev/null\n+++ b/package-lock.json\n@@ -0,0 +1,5 @@\n+{\n+  \"name\": \"atelier\",\n+  \"lockfileVersion\": 3,\n+  \"packages\": {}\n+}\n"
    },
    {
     "path": "src/cart.js",
     "added": 8,
     "removed": 7,
     "status": "modified",
     "oldPath": null,
     "patch": "diff --git a/src/cart.js b/src/cart.js\nindex acfd382..4751517 100644\n--- a/src/cart.js\n+++ b/src/cart.js\n@@ -1,13 +1,14 @@\n // Panier\n-export function total(items) {\n-  let sum = 0;\n-  for (const item of items) {\n-    sum += item.price * item.qty;\n-  }\n-  return sum;\n+import { applyCode } from \"./discount.js\";\n+\n+export function total(items, code = null) {\n+  const sum = items.reduce((acc, item) => acc + item.price * item.qty, 0);\n+  return code ? applyCode(sum, code) : sum;\n }\n \n export function addItem(cart, item) {\n-  cart.push(item);\n+  const existing = cart.find((line) => line.id === item.id);\n+  if (existing) existing.qty += item.qty;\n+  else cart.push(item);\n   return cart;\n }\n"
    },
    {
     "path": "src/discount.js",
     "added": 7,
     "removed": 0,
     "status": "added",
     "oldPath": null,
     "patch": "diff --git a/src/discount.js b/src/discount.js\nnew file mode 100644\nindex 0000000..dcf96ba\n--- /dev/null\n+++ b/src/discount.js\n@@ -0,0 +1,7 @@\n+// Remises\n+export const CODES = { BIENVENUE: 0.1, FIDELE: 0.15 };\n+\n+export function applyCode(sum, code) {\n+  const rate = CODES[String(code).toUpperCase()] || 0;\n+  return Math.round(sum * (1 - rate) * 100) / 100;\n+}\n"
    },
    {
     "path": "src/ui/checkout.jsx",
     "added": 5,
     "removed": 1,
     "status": "modified",
     "oldPath": null,
     "patch": "diff --git a/src/ui/checkout.jsx b/src/ui/checkout.jsx\nindex 7d67861..0e9f144 100644\n--- a/src/ui/checkout.jsx\n+++ b/src/ui/checkout.jsx\n@@ -1,8 +1,12 @@\n+import { useState } from \"react\";\n import { total } from \"../cart.js\";\n \n export function Checkout({ items }) {\n+  const [code, setCode] = useState(\"\");\n+  const sum = total(items, code);\n   return <section className=\"checkout\">\n     <h2>Paiement</h2>\n-    <p>Total : {total(items)} €</p>\n+    <label>Code promo <input value={code} onChange={(e) => setCode(e.target.value)}/></label>\n+    <p>Total : {sum} €</p>\n   </section>;\n }\n"
    },
    {
     "path": "test/discount.test.js",
     "added": 5,
     "removed": 0,
     "status": "added",
     "oldPath": null,
     "patch": "diff --git a/test/discount.test.js b/test/discount.test.js\nnew file mode 100644\nindex 0000000..d48b405\n--- /dev/null\n+++ b/test/discount.test.js\n@@ -0,0 +1,5 @@\n+import assert from \"node:assert/strict\";\n+import { applyCode } from \"../src/discount.js\";\n+\n+assert.equal(applyCode(100, \"bienvenue\"), 90);\n+assert.equal(applyCode(100, \"inconnu\"), 100);\n"
    }
   ],
   "truncated": false,
   "excluded": []
  }
 },
 "commits": {
  "repo": true,
  "top": "/home/demo/atelier",
  "branch": "feat/remises",
  "base": "main",
  "upstream": null,
  "head": "d9434a9b1cdfea7bd2b7142b80136e5c77820e16",
  "onBase": false,
  "ahead": 1,
  "behind": 0,
  "dirty": 4,
  "remote": null,
  "commits": [
   {
    "hash": "d9434a9b1cdfea7bd2b7142b80136e5c77820e16",
    "short": "d9434a9",
    "author": "Camille Demo",
    "date": "2026-11-26T09:49:50+01:00",
    "merge": false,
    "subject": "feat(remises): codes promo de base",
    "pushed": false,
    "added": 7,
    "removed": 0
   },
   {
    "hash": "d4cf30212691ff324f3ebe6cf0dd7b7bb81f282a",
    "short": "d4cf302",
    "author": "Camille Demo",
    "date": "2026-11-26T09:49:50+01:00",
    "merge": false,
    "subject": "feat: boutique initiale",
    "pushed": false,
    "added": 28,
    "removed": 0
   }
  ]
 },
 "files": {
  "files": [
   "package-lock.json",
   "test/discount.test.js",
   "README.md",
   "package.json",
   "src/cart.js",
   "src/discount.js",
   "src/ui/checkout.jsx"
  ],
  "truncated": false
 },
 "file": {
  "src/cart.js": {
   "path": "src/cart.js",
   "size": 402,
   "binary": false,
   "content": "// Panier\nimport { applyCode } from \"./discount.js\";\n\nexport function total(items, code = null) {\n  const sum = items.reduce((acc, item) => acc + item.price * item.qty, 0);\n  return code ? applyCode(sum, code) : sum;\n}\n\nexport function addItem(cart, item) {\n  const existing = cart.find((line) => line.id === item.id);\n  if (existing) existing.qty += item.qty;\n  else cart.push(item);\n  return cart;\n}\n",
   "language": "javascript",
   "ref": null,
   "readOnly": false,
   "version": "b7969b11"
  },
  "src/discount.js": {
   "path": "src/discount.js",
   "size": 214,
   "binary": false,
   "content": "// Remises\nexport const CODES = { BIENVENUE: 0.1, FIDELE: 0.15 };\n\nexport function applyCode(sum, code) {\n  const rate = CODES[String(code).toUpperCase()] || 0;\n  return Math.round(sum * (1 - rate) * 100) / 100;\n}\n",
   "language": "javascript",
   "ref": null,
   "readOnly": false,
   "version": "d499b330"
  }
 },
 "commitDiffs": {
  "d9434a9b1cdfea7bd2b7142b80136e5c77820e16": {
   "repo": true,
   "top": "/home/demo/atelier",
   "branch": "feat/remises",
   "base": "main",
   "upstream": null,
   "head": "d9434a9b1cdfea7bd2b7142b80136e5c77820e16",
   "onBase": false,
   "ahead": 1,
   "behind": 0,
   "dirty": 4,
   "remote": null,
   "source": "commit",
   "ref": "d9434a9b1cdfea7bd2b7142b80136e5c77820e16",
   "commit": {
    "hash": "d9434a9b1cdfea7bd2b7142b80136e5c77820e16",
    "short": "d9434a9",
    "author": "Camille Demo",
    "date": "2026-11-26T09:49:50+01:00",
    "subject": "feat(remises): codes promo de base",
    "body": ""
   },
   "files": [
    {
     "path": "src/discount.js",
     "added": 7,
     "removed": 0,
     "status": "added",
     "oldPath": null,
     "patch": "diff --git a/src/discount.js b/src/discount.js\nnew file mode 100644\nindex 0000000..dcf96ba\n--- /dev/null\n+++ b/src/discount.js\n@@ -0,0 +1,7 @@\n+// Remises\n+export const CODES = { BIENVENUE: 0.1, FIDELE: 0.15 };\n+\n+export function applyCode(sum, code) {\n+  const rate = CODES[String(code).toUpperCase()] || 0;\n+  return Math.round(sum * (1 - rate) * 100) / 100;\n+}\n"
    }
   ],
   "truncated": false,
   "excluded": []
  },
  "d4cf30212691ff324f3ebe6cf0dd7b7bb81f282a": {
   "repo": true,
   "top": "/home/demo/atelier",
   "branch": "feat/remises",
   "base": "main",
   "upstream": null,
   "head": "d9434a9b1cdfea7bd2b7142b80136e5c77820e16",
   "onBase": false,
   "ahead": 1,
   "behind": 0,
   "dirty": 4,
   "remote": null,
   "source": "commit",
   "ref": "d4cf30212691ff324f3ebe6cf0dd7b7bb81f282a",
   "commit": {
    "hash": "d4cf30212691ff324f3ebe6cf0dd7b7bb81f282a",
    "short": "d4cf302",
    "author": "Camille Demo",
    "date": "2026-11-26T09:49:50+01:00",
    "subject": "feat: boutique initiale",
    "body": ""
   },
   "files": [
    {
     "path": "README.md",
     "added": 3,
     "removed": 0,
     "status": "added",
     "oldPath": null,
     "patch": "diff --git a/README.md b/README.md\nnew file mode 100644\nindex 0000000..6963e57\n--- /dev/null\n+++ b/README.md\n@@ -0,0 +1,3 @@\n+# Atelier\n+\n+Petite boutique de démonstration.\n"
    },
    {
     "path": "package.json",
     "added": 4,
     "removed": 0,
     "status": "added",
     "oldPath": null,
     "patch": "diff --git a/package.json b/package.json\nnew file mode 100644\nindex 0000000..e7f5e2a\n--- /dev/null\n+++ b/package.json\n@@ -0,0 +1,4 @@\n+{\n+  \"name\": \"atelier\",\n+  \"version\": \"1.0.0\"\n+}\n"
    },
    {
     "path": "src/cart.js",
     "added": 13,
     "removed": 0,
     "status": "added",
     "oldPath": null,
     "patch": "diff --git a/src/cart.js b/src/cart.js\nnew file mode 100644\nindex 0000000..acfd382\n--- /dev/null\n+++ b/src/cart.js\n@@ -0,0 +1,13 @@\n+// Panier\n+export function total(items) {\n+  let sum = 0;\n+  for (const item of items) {\n+    sum += item.price * item.qty;\n+  }\n+  return sum;\n+}\n+\n+export function addItem(cart, item) {\n+  cart.push(item);\n+  return cart;\n+}\n"
    },
    {
     "path": "src/ui/checkout.jsx",
     "added": 8,
     "removed": 0,
     "status": "added",
     "oldPath": null,
     "patch": "diff --git a/src/ui/checkout.jsx b/src/ui/checkout.jsx\nnew file mode 100644\nindex 0000000..7d67861\n--- /dev/null\n+++ b/src/ui/checkout.jsx\n@@ -0,0 +1,8 @@\n+import { total } from \"../cart.js\";\n+\n+export function Checkout({ items }) {\n+  return <section className=\"checkout\">\n+    <h2>Paiement</h2>\n+    <p>Total : {total(items)} €</p>\n+  </section>;\n+}\n"
    }
   ],
   "truncated": false,
   "excluded": []
  }
 },
 "draft": {
  "commit": {
   "subject": "fix: update package-lock.json, cart.js et 2 autres",
   "body": "",
   "files": 4,
   "source": "heuristic",
   "convention": {
    "conventional": true,
    "scoped": true,
    "lowercase": true
   },
   "branch": "feat/remises",
   "base": "main",
   "onBase": false
  }
 }
};
