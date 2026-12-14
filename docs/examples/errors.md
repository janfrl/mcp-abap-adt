---
title: "Errors as a client receives them"
kind: "tool"
requests:
  - "dev  GET /sap/bc/adt/oo/classes/ZCL_NO_SUCH_CLASS/source/main  404"
---

```json [GetClass]
{
  "class_name": "ZCL_PRICING",
  "system": "tst"
}
```

```text [Result, isError: true]
Error: Unknown system "tst". Configured systems: dev, qas, prd.
```

```json [GetClass]
{
  "class_name": "ZCL_NO_SUCH_CLASS",
  "system": "dev"
}
```

```text [Result, isError: true]
Error: <?xml version="1.0" encoding="utf-8"?><exc:exception xmlns:exc="http://www.sap.com/abapxml/types/communicationframework"><namespace id="com.sap.adt"/><type id="ExceptionResourceNotFound"/><message lang="EN">Resource /sap/bc/adt/oo/classes/ZCL_NO_SUCH_CLASS/source/main does not exist.</message><localizedMessage lang="EN">Resource /sap/bc/adt/oo/classes/ZCL_NO_SUCH_CLASS/source/main does not exist.</localizedMessage><properties/></exc:exception>
```
