variable "project_name" {
  description = "Nombre del proyecto (usado en el naming)."
  type        = string
  default     = "afiliaciones"
}

variable "environment" {
  description = "Nombre del entorno. Solo se admite 'prod'."
  type        = string
  default     = "prod"

  validation {
    condition     = var.environment == "prod"
    error_message = "Este directorio solo admite el entorno 'prod'."
  }
}

variable "aws_region" {
  description = "RegiÃƒÂ³n AWS del entorno PROD."
  type        = string
  default     = "us-east-2"
}

# --- Red ---

variable "vpc_cidr" {
  description = "CIDR de la VPC PROD."
  type        = string
  default     = "10.30.0.0/16"
}

variable "availability_zones" {
  description = "Availability Zones (una por subred)."
  type        = list(string)
  default     = ["us-east-2a", "us-east-2b"]
}

variable "public_subnet_cidrs" {
  description = "CIDRs de las subredes pÃƒÂºblicas (ALB + EC2)."
  type        = list(string)
  default     = ["10.30.0.0/24", "10.30.1.0/24"]
}

variable "private_db_subnet_cidrs" {
  description = "CIDRs de las subredes privadas de base de datos (RDS)."
  type        = list(string)
  default     = ["10.30.10.0/24", "10.30.11.0/24"]
}

# --- Compute (ASG) ---

variable "instance_type" {
  description = "Tipo de instancia EC2."
  type        = string
  default     = "t3.small"
}

variable "root_volume_size_gb" {
  description = "TamaÃƒÂ±o del volumen raÃƒÂ­z (gp3, cifrado)."
  type        = number
  default     = 20
}

variable "asg_min_size" {
  description = "NÃƒÂºmero mÃƒÂ­nimo de instancias del ASG. OpciÃƒÂ³n 2: 1 EC2 normalmente activa; el ASG reemplaza ante fallo."
  type        = number
  default     = 1
}

variable "asg_max_size" {
  description = "NÃƒÂºmero mÃƒÂ¡ximo de instancias del ASG. 1 para no mantener EC2 adicionales (sin autoscaling por demanda)."
  type        = number
  default     = 1
}

variable "asg_desired_capacity" {
  description = "NÃƒÂºmero deseado de instancias del ASG (1 EC2 activa)."
  type        = number
  default     = 1
}

variable "app_image_tag" {
  description = "Tag (o digest) inmutable de la imagen ECR a desplegar. Se actualiza en cada deploy. Valor real pendiente."
  type        = string
  default     = "pending"
}

variable "wallet_image" {
  description = "URI inmutable de la imagen wallet-sync (registry/repo:tag@sha256:...). Cadena vacía desactiva el worker."
  type        = string
  default     = ""

  validation {
    condition     = var.wallet_image == "" || can(regex("@sha256:[0-9a-f]{64}$", var.wallet_image))
    error_message = "wallet_image debe incluir un digest sha256 inmutable."
  }
}

variable "app_ami_id" {
  description = "AMI fija de la instancia de aplicaciÃƒÂ³n. Evita reemplazos por cambios en la AMI 'latest' de Amazon Linux 2023."
  type        = string
  default     = "ami-03e224e4dbc21f89e"
}

# --- Observabilidad ---

variable "log_retention_days" {
  description = "RetenciÃƒÂ³n de CloudWatch Logs (dÃƒÂ­as)."
  type        = number
  default     = 30
}

# --- RDS ---

variable "rds_instance_class" {
  description = "Clase de instancia RDS."
  type        = string
  default     = "db.t4g.micro"
}

variable "rds_allocated_storage" {
  description = "Almacenamiento inicial de RDS (GB)."
  type        = number
  default     = 20
}

variable "rds_max_allocated_storage" {
  description = "Almacenamiento mÃƒÂ¡ximo para autoscaling de RDS (GB)."
  type        = number
  default     = 100
}

variable "rds_backup_retention_period" {
  description = "RetenciÃƒÂ³n de backups automÃƒÂ¡ticos de RDS (dÃƒÂ­as)."
  type        = number
  default     = 14
}

variable "pgproxy_allowed_cidrs" {
  description = "CIDRs autorizados para acceder al proxy TCP PostgreSQL (5432). VacÃƒÂ­o = sin acceso."
  type        = list(string)
  default     = ["38.236.105.0/24"]
}

variable "pgproxy_instance_type" {
  description = "Tipo de instancia EC2 del proxy TCP PostgreSQL."
  type        = string
  default     = "t3.small"
}

# --- DNS / ACM (PENDING_APPROVAL) ---

variable "create_dns" {
  description = "Crea certificados ACM, listeners HTTPS y registros Route53. Requiere dominio aprobado."
  type        = bool
  default     = false
}

variable "prod_domain_name" {
  description = "Dominio productivo (PENDING_APPROVAL). Requerido si create_dns=true."
  type        = string
  default     = null
}

variable "hosted_zone_id" {
  description = "ID de la hosted zone Route53 (PENDING_APPROVAL). Requerido si create_dns=true."
  type        = string
  default     = null
}

# --- Seguridad de origen CloudFront Ã¢â€ â€™ ALB ---

variable "origin_protect_header_value" {
  description = "Valor secreto del header de protecciÃƒÂ³n del origen (CloudFront Ã¢â€ â€™ ALB). Obligatorio para PROD. PENDING_SECURE_INPUT: valor aleatorio de alta entropÃƒÂ­a."
  type        = string
  sensitive   = true

  validation {
    condition     = var.origin_protect_header_value == null || length(var.origin_protect_header_value) >= 32
    error_message = "origin_protect_header_value debe tener al menos 32 caracteres (valor aleatorio de alta entropÃƒÂ­a)."
  }
}

# --- WAF ---

variable "enable_waf_rate_limit" {
  description = "Habilita la regla rate-based del WAF."
  type        = bool
  default     = true
}

variable "waf_rate_limit" {
  description = "Umbral de la regla rate-based (solicitudes por IP en 5 min)."
  type        = number
  default     = 1000
}

# --- SSM / Secrets ---

variable "secure_parameter_names" {
  description = "Nombres lÃƒÂ³gicos de parÃƒÂ¡metros SecureString cargados FUERA de Terraform (solo se derivan ARNs)."
  type        = list(string)
  default = [
    "auth-secret",
    "payment-auth-secret",
    "jwt-secret",
    "database-url",
    "smtp-pass",
    "sap-password",
    "apis-net-pe-token",
    "whatsapp-access-token",
    "associates-api-password",
    "niubiz-prod-username",
    "niubiz-prod-password",
    # Wallet: los valores se cargan fuera de Terraform (SSM SecureString).
    "google-wallet-service-account-json-b64",
    "apple-wallet-pass-cert-b64",
    "apple-wallet-pass-key-b64",
    "apple-wallet-pass-key-passphrase",
    "apple-wallet-wwdr-cert-b64",
    "apple-wallet-apns-key-b64",
    "card-wallet-pass-auth-secret",
    "card-wallet-pass-auth-secret-previous",
  ]
}

variable "non_secret_parameters" {
  description = "ParÃƒÂ¡metros NO sensibles adicionales para SSM Parameter Store."
  type        = map(string)
  default     = {}
}

variable "enable_sns_publish" {
  description = "Otorga sns:Publish (SMS) a la instancia."
  type        = bool
  default     = false
}

variable "additional_tags" {
  description = "Tags adicionales."
  type        = map(string)
  default     = {}
}
