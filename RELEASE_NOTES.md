### 👀 Highlights

2.10 makes the server cheaper for a model to use: the tool list and the answers are shorter, and what a model needs is still there.

- **The tool list costs over a third fewer tokens.** A client sends the list along with every turn of a conversation, whether SAP is asked or not. Measured with Claude models it now takes 3,200 to 3,700 tokens instead of 4,900 to 6,000.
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

The changes were measured, not guessed: three Claude models solved 13 tasks against a demo system three times each, before and after. They needed a fifth to a quarter fewer input tokens per task and 165 tool calls instead of 187. 116 of the 117 runs were solved, against 117 before: one model once declined a task without calling a tool, which twelve repeats of that task did not show again.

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
