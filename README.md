# tracking-notifier
Multi-tenant shipment tracking microservice that stores status events and notifies clients via webhooks with retries. 


# Decisions

shipment in EN_RUTA cannot go back to CREADA
A shipment can go from CREADA straight to ENTREGADA or DEVUELTA

