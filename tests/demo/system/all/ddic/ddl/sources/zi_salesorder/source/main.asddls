@AccessControl.authorizationCheck: #CHECK
@EndUserText.label: 'Sales order'
define view entity ZI_SalesOrder
  as select from vbak
{
  key vbeln as SalesOrder,
      erdat as CreatedOn,
      auart as OrderType,
      @Semantics.amount.currencyCode: 'Currency'
      netwr as NetValue,
      waerk as Currency,
      kunnr as SoldToParty
}
