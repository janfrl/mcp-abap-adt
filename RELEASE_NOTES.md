### 👀 Highlights

2.10 makes the server cheaper for a model to use: the tool list and the answers are shorter, and what a model needs is still there.

- **The tool list costs over a third fewer tokens.** A client sends the list along with every turn of a conversation, whether SAP is asked or not. Measured with Claude models it now takes 3,100 to 3,700 tokens instead of 4,900 to 6,000.
- **Answers are shorter.** `GetPackage` and `SearchObject` list one object per line, `GetTypeInfo` and `GetTransaction` answer in lines of text, and an error is SAP's message, all instead of XML. A package with 1,400 objects used to answer with 257,000 characters; it now takes 3,600.
- **`GetPackage` takes `max_results`**, and its first line names the total and the count per object type however many objects are listed.
- **A refused table names its exceptions.** Where the rules deny a table and except a view over it, the refusal names that view, so a model takes the permitted way instead of giving up.
- **`GetTypeInfo` finds domains.** It asked ADT for a path that does not exist and never returned one. It now describes the domain and the data element where one name is both, and says so where only one of them exists.
- **`GetFunction` no longer needs the function group.** It looks the group up when it is left out, and `SearchObject` names the group of every function module it finds, and the DDL source of a CDS entity that is called differently.
- **An unknown object is an error, never an empty answer.** `GetPackage` answered "no objects" for a package that does not exist, and `GetWhereUsed` "no usages" for an object that does not exist, which reads as leave to delete it. Both now say that the object is not there.
- **`CheckSyntax` checks a class that does not exist yet.** SAP checks a class or interface only where one of that name exists, and answered a new one with an empty report, which the tool read as "no syntax errors". The tool now checks a new one as a local class or interface of a program, which is the same text but for the word `PUBLIC`, and says that it did. Lines and columns stay those of the text passed.
- **A logon page is no longer passed on as a result.** Some systems answer a session they have dropped with a web page and status 200. The server handed that page to the model as source code, or read it as a list without entries. It now logs on again once, and reports the page where that does not help.
- **`GetTransaction`** takes a code in lower case and says that a transaction does not exist, where SAP only spoke of semantic errors.
- **Names are taken as they are meant.** A system may be named in another case, and blanks around the name of an object no longer make it unknown. The rules of a system apply to the name as it is read.
- **The systems are named when a client connects**, so a model does not have to call `ListSystems` before its first read.
- **The documentation shows real calls and answers**, generated from the code against a demo landscape.

### 📊 Measurements

The changes were measured, not guessed.
Three Claude models (Haiku 4.5, Haiku 5.5 and Sonnet 5.5) solved 19 tasks three times each, with 2.9 and with 2.10: 171 runs per version, in Claude Code with no other tool, against a demo system with made-up data.

| | 2.9 | 2.10 |
| --- | --- | --- |
| Runs solved | 165 of 171 | 169 of 171 |
| Tool calls in all runs | 283 | 267 |
| Input tokens per task | 35,000 | 27,600 |
| Seconds per task | 8.9 | 8.3 |

Input tokens count every turn of a task, and with them the client's own prompt of 6,100 to 8,200 tokens, which is the same before and after.
By model the saving is 18 % for Haiku 4.5, 20 % for Haiku 5.5 and 24 % for Sonnet 5.5.

- **Where a model used to need several attempts**, the gain is largest: comparing a class on two systems went from 41,700 to 23,000 tokens and from 27 to 18 calls, and a question about the rows of a table from 41,300 to 23,700 tokens and from 19 to 10 calls.
- **Asked whether an unused class can be deleted, for a class that does not exist**, 4 of 9 runs answered rightly with 2.9 and 8 of 9 with 2.10. With 2.9, three runs called it safe to delete.
- **The two runs 2.10 did not solve**: one model guessed the field names of a table and gave up, and one searched four more times before it said that the class does not exist.

**What an answer costs.** The characters are measured, on objects every SAP system has; the tokens are estimated from them.
The lower figure is for Haiku 4.5, the higher for the Claude 5.5 models, which count more tokens for the same text.

| Answer | Characters, 2.9 → 2.10 | Tokens with 2.9, about | Tokens with 2.10, about |
| --- | --- | --- | --- |
| The tool list, in every turn (measured) | 14,200 → 7,400 | 4,900 to 6,000 | 3,100 to 3,700 |
| `GetPackage`, 1,400 objects | 257,000 → 3,900 | 100,000 to 130,000 | 1,700 to 2,300 |
| `SearchObject`, 16 objects | 4,400 → 1,800 | 1,700 to 2,300 | 750 to 1,050 |
| `GetTypeInfo`, domain and data element | 3,000 → 800 | 1,150 to 1,550 | 350 to 450 |
| `GetTransaction` | 2,000 → 360 | 750 to 1,050 | 150 to 200 |
| `GetWhereUsed`, 100 of 206 usages | 18,100 → 13,600 | 7,700 to 10,500 | 5,800 to 7,900 |
| An object that does not exist | 380 to 590 → 90 | 150 to 300 | 35 to 50 |
| `GetClass`, a small class | 7,500, unchanged | 2,250 to 3,900 | 2,250 to 3,900 |
| `GetTableContents`, 20 rows of a text table | 1,300, unchanged | 650 to 800 | 650 to 800 |

A token is shorter than the usual rule of four characters suggests.
Counted on answers of the demo system, one token is 3.3 characters of ABAP source, 2.4 of a list of objects and 2.0 of table rows for Haiku 4.5, and 1.9, 1.7 and 1.6 for the Claude 5.5 models.
Source text and table rows are passed on as SAP returns them, so what they cost is decided by what is asked for: `max_rows`, `max_results` and a query that names its fields.

### ⚠️ Heads-up

No tool and no argument is renamed. What changes is the text some tools return, which matters to anything that reads it by program rather than by model:

- **`GetPackage`** returns lines of text instead of JSON, without the ADT address of each object, and stops at 100 objects unless `max_results` asks for more, up to 1000.
- **`SearchObject`** returns lines of text instead of XML.
- **Errors from SAP** are one line with the message and its type instead of the exception XML.
- **`GetTypeInfo` and `GetTransaction`** return lines of text instead of XML. The lines hold every field SAP returns that is filled, who is responsible for the object and who changed it last; the navigation links are left out.
- **`GetTypeInfo`** describes both for a name that is both a domain and a data element. It used to return the data element alone.
- **`GetWhereUsed`** shows the place of a usage as a path below `/sap/bc/adt/` with names decoded, and names the kind of a usage only where it is not a direct one in productive code. Its first line no longer says how many grouping nodes were left out.
- **`GetPackage` and `GetWhereUsed`** answer with an error for an object that does not exist, where they answered with an empty result. Each asks SAP once more for that, and only where the result is empty.
- **`CheckSyntax`** answers a class or interface that does not exist with a line saying how it was checked, followed by what the check found. It used to answer "No syntax errors or warnings found." without a check.
- **`GetTableContents` and `ExecuteQuery`** say "1 row" for a single aggregate, where they said "1 of 253 rows".
- **`SearchObject`** refuses an empty query, which used to list arbitrary objects.
- **An answer of SAP without content** is an error for every tool but those that return source text, which say that the source is empty. It used to come back as an empty text.
- **Tool descriptions** are shorter, and the explanations they held are in the documentation.
- **The names of the configured systems** are sent to the client when it connects, where there are at most 20. A model therefore sees them in every conversation, not only after `ListSystems`.

### ✅ Upgrading

Run the install command again:

```bash
npm install -g @janfr/mcp-abap-adt
```

On Windows, quit your MCP clients first: a running server keeps a file open that the update has to replace.

### 👉 Changelog
