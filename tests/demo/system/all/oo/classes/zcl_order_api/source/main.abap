CLASS zcl_order_api DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
    METHODS submit
      IMPORTING customer        TYPE kunnr
                items           TYPE STANDARD TABLE
      RETURNING VALUE(order_id) TYPE vbeln_va
      RAISING   zcx_order_invalid.
ENDCLASS.

CLASS zcl_order_api IMPLEMENTATION.
  METHOD submit.
    " An order without a customer or without items is refused before anything is created.
    IF customer IS INITIAL.
      RAISE EXCEPTION NEW zcx_order_invalid( ).
    ENDIF.
    IF items IS INITIAL.
      RAISE EXCEPTION NEW zcx_order_invalid( ).
    ENDIF.

    " Creating the order is the business of the sales order class.
    DATA(order) = NEW zcl_sales_order( ).
    order_id = order->create_order( customer = customer
                                    items    = items ).
  ENDMETHOD.
ENDCLASS.
