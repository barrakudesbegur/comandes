/**
 * A real answer of Redsys's query service (Consulta SOAP, `Monitor`), from Redsys's public test environment (sis-t,
 * the public test terminal 999008881, published by Redsys at pagosonline.redsys.es › Tarjetas y entornos de prueba),
 * fetched on 9 Dec 2026 for order `6777044453`: a 10,00 € payment (type 0, `0000`) and three refunds of it (type 3,
 * `0900`: 2,00 €, 2,00 € and 1,00 €), signed with the public test key. Test cards only; nothing of the association's.
 */
export const MONITOR_ORDER = '6777044453';

export const MONITOR_ANSWER =
  '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:soapenc="http://sc' +
  'hemas.xmlsoap.org/soap/encoding/" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www' +
  '.w3.org/2001/XMLSchema-instance"><soapenv:Header/><soapenv:Body><p259:consultaOperacionesResponse xm' +
  'lns:p259="http://webservices.apl02.redsys.es"><consultaOperacionesReturn>&lt;Messages&gt;&lt;Version' +
  ' Ds_Version=&quot;0.0&quot;&gt;&lt;Message&gt;&lt;Response&gt;&lt;Ds_MerchantCode&gt;999008881&lt;/D' +
  's_MerchantCode&gt;&lt;Ds_Terminal&gt;1&lt;/Ds_Terminal&gt;&lt;Ds_Order&gt;6777044453&lt;/Ds_Order&gt' +
  ';&lt;Ds_TransactionType&gt;3&lt;/Ds_TransactionType&gt;&lt;Ds_Date&gt;2026-12-07&lt;/Ds_Date&gt;&lt;' +
  'Ds_Hour&gt;22:19:48&lt;/Ds_Hour&gt;&lt;Ds_Amount&gt;100&lt;/Ds_Amount&gt;&lt;Ds_Currency&gt;978&lt;/' +
  'Ds_Currency&gt;&lt;Ds_CardNumber&gt;557644******5037&lt;/Ds_CardNumber&gt;&lt;Ds_SecurePayment&gt;0&' +
  'lt;/Ds_SecurePayment&gt;&lt;Ds_State&gt;F&lt;/Ds_State&gt;&lt;Ds_Response&gt;0900&lt;/Ds_Response&gt' +
  ';&lt;/Response&gt;&lt;Response&gt;&lt;Ds_MerchantCode&gt;999008881&lt;/Ds_MerchantCode&gt;&lt;Ds_Ter' +
  'minal&gt;1&lt;/Ds_Terminal&gt;&lt;Ds_Order&gt;6777044453&lt;/Ds_Order&gt;&lt;Ds_TransactionType&gt;3' +
  '&lt;/Ds_TransactionType&gt;&lt;Ds_Date&gt;2026-12-07&lt;/Ds_Date&gt;&lt;Ds_Hour&gt;22:09:23&lt;/Ds_H' +
  'our&gt;&lt;Ds_Amount&gt;200&lt;/Ds_Amount&gt;&lt;Ds_Currency&gt;978&lt;/Ds_Currency&gt;&lt;Ds_CardNu' +
  'mber&gt;557644******5037&lt;/Ds_CardNumber&gt;&lt;Ds_SecurePayment&gt;0&lt;/Ds_SecurePayment&gt;&lt;' +
  'Ds_State&gt;F&lt;/Ds_State&gt;&lt;Ds_Response&gt;0900&lt;/Ds_Response&gt;&lt;/Response&gt;&lt;Respon' +
  'se&gt;&lt;Ds_MerchantCode&gt;999008881&lt;/Ds_MerchantCode&gt;&lt;Ds_Terminal&gt;1&lt;/Ds_Terminal&g' +
  't;&lt;Ds_Order&gt;6777044453&lt;/Ds_Order&gt;&lt;Ds_TransactionType&gt;3&lt;/Ds_TransactionType&gt;&' +
  'lt;Ds_Date&gt;2026-12-07&lt;/Ds_Date&gt;&lt;Ds_Hour&gt;22:08:44&lt;/Ds_Hour&gt;&lt;Ds_Amount&gt;200&' +
  'lt;/Ds_Amount&gt;&lt;Ds_Currency&gt;978&lt;/Ds_Currency&gt;&lt;Ds_CardNumber&gt;557644******5037&lt;' +
  '/Ds_CardNumber&gt;&lt;Ds_SecurePayment&gt;0&lt;/Ds_SecurePayment&gt;&lt;Ds_State&gt;F&lt;/Ds_State&g' +
  't;&lt;Ds_Response&gt;0900&lt;/Ds_Response&gt;&lt;/Response&gt;&lt;Response&gt;&lt;Ds_MerchantCode&gt' +
  ';999008881&lt;/Ds_MerchantCode&gt;&lt;Ds_Terminal&gt;1&lt;/Ds_Terminal&gt;&lt;Ds_Order&gt;6777044453' +
  '&lt;/Ds_Order&gt;&lt;Ds_TransactionType&gt;0&lt;/Ds_TransactionType&gt;&lt;Ds_Date&gt;2026-12-07&lt;' +
  '/Ds_Date&gt;&lt;Ds_Hour&gt;22:08:24&lt;/Ds_Hour&gt;&lt;Ds_Amount&gt;1000&lt;/Ds_Amount&gt;&lt;Ds_Cur' +
  'rency&gt;978&lt;/Ds_Currency&gt;&lt;Ds_CardNumber&gt;557644******5037&lt;/Ds_CardNumber&gt;&lt;Ds_Se' +
  'curePayment&gt;0&lt;/Ds_SecurePayment&gt;&lt;Ds_State&gt;F&lt;/Ds_State&gt;&lt;Ds_Response&gt;0000&l' +
  't;/Ds_Response&gt;&lt;/Response&gt;&lt;/Message&gt;&lt;/Version&gt;&lt;Signature&gt;ZBHLbq9HxIRjSKYP' +
  'Dxg3nhgVTbNogQ5zH8k50qipT+Y=&lt;/Signature&gt;&lt;/Messages&gt;</consultaOperacionesReturn></p259:co' +
  'nsultaOperacionesResponse></soapenv:Body></soapenv:Envelope>';
