---
name: Permisos del catálogo de servicios
description: The owner's rule that supervisors consume the catalog but only ADMIN can change it.
---

El usuario pidió que los servicios se muestren directamente al supervisor, sin posibilidad de editar: “solo esa opcion lo tendra el adm”.

**Why:** El catálogo, sus precios y sus tiempos deben ser definidos centralmente por ADMIN, no por cada supervisor.

**How to apply:** Mantener visibles nombres, precios y tiempos para supervisores, pero reservar creación, edición, retiro y reactivación a ADMIN. Aplicar el permiso tanto en la interfaz como en las operaciones del servidor, no solo al campo de duración.
