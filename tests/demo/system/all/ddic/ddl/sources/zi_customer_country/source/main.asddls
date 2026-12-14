@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Customer and country, nothing else'
define view entity ZI_Customer_Country
  as select from kna1
{
  key kunnr as Customer,
      land1 as Country
}
