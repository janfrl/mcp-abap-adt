CLASS zcl_pricing DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
    METHODS calculate
      IMPORTING gross      TYPE netwr_ak
                discount   TYPE p
      RETURNING VALUE(net) TYPE netwr_ak.
ENDCLASS.

CLASS zcl_pricing IMPLEMENTATION.
  METHOD calculate.
    net = gross * ( 100 - discount ) / 100.
  ENDMETHOD.
ENDCLASS.
