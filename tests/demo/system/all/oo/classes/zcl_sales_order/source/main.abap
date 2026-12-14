CLASS zcl_sales_order DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
    TYPES ty_items TYPE STANDARD TABLE OF zsales_item WITH EMPTY KEY.
    METHODS create_order
      IMPORTING customer        TYPE kunnr
                items           TYPE ty_items
      RETURNING VALUE(order_id) TYPE vbeln_va.
ENDCLASS.

CLASS zcl_sales_order IMPLEMENTATION.
  METHOD create_order.
    LOOP AT items INTO DATA(item).
      SELECT SINGLE price FROM zsales_price
        WHERE material = @item-material
        INTO @DATA(price).
      order_id = zcl_order_number=>next( ).
    ENDLOOP.
  ENDMETHOD.
ENDCLASS.
