CLASS zcl_pricing DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
    METHODS calculate
      IMPORTING gross      TYPE netwr_ak
                discount   TYPE p
      RETURNING VALUE(net) TYPE netwr_ak.
  PRIVATE SECTION.
    METHODS round_net
      IMPORTING value          TYPE netwr_ak
      RETURNING VALUE(rounded) TYPE netwr_ak.
ENDCLASS.

CLASS zcl_pricing IMPLEMENTATION.
  METHOD calculate.
    net = gross * ( 100 - discount ) / 100.
    net = round_net( net ).
  ENDMETHOD.

  METHOD round_net.
    rounded = round( val = value dec = 2 ).
  ENDMETHOD.
ENDCLASS.
