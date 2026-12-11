"""Estimación de costos del entorno demo (research.md R8 y R17; FR-006b).

Uso: python3 -I costo.py <precios.json> <servicios.json> [normal|carga|todo]
Lee los precios consultados y los tamaños de los contenedores (los mismos que usa Terraform) y muestra el costo
por día encendido (Spot y on-demand, nivel normal y carga), apagado y el ejemplo de 8 días. Es una estimación,
no una factura: Spot varía y el uso del ALB y de los registros depende del tráfico.
"""

import json
import sys

HORAS_DIA = 24
DIAS_MES = 30


def cargar(ruta):
    with open(ruta, encoding="utf-8") as f:
        return json.load(f)


def video(p):
    """Almacenamiento de video en S3 (spec 015). CloudFront queda dentro de su nivel gratuito permanente y la
    lectura S3 → Fargate en la misma región no cobra transferencia; se cobra igual encendido o apagado."""
    return p["videos_gb"] * p["s3_gb_mes"] / DIAS_MES


def calcular(p, servicios, nivel, capacidad):
    """Costo diario por servicio de AWS con el entorno encendido."""
    minimo = 2 if nivel == "carga" else 1
    if nivel == "carga" and "pgbouncer" in servicios:
        # En carga, un PgBouncer más hacia la réplica de lectura (misma imagen y tamaño; ecs.tf).
        servicios = {**servicios, "pgbouncer-replica": servicios["pgbouncer"]}
    tareas = len(servicios) * minimo
    vcpu_h = sum(s["cpu"] / 1024 for s in servicios.values()) * minimo
    gb_h = sum(s["memoria"] / 1024 for s in servicios.values()) * minimo
    computo = (vcpu_h * p["fargate_vcpu_hora"] + gb_h * p["fargate_gb_hora"]) * HORAS_DIA
    if capacidad == "spot":
        computo *= 1 - p["fargate_spot_descuento"]
    ipv4_tareas = tareas * p["ipv4_hora"] * HORAS_DIA

    alb = (p["alb_hora"] + p["alb_lcu_hora"] * p["alb_lcu_promedio"][nivel] + p["alb_ipv4"] * p["ipv4_hora"]) * HORAS_DIA
    instancias_rds = 2 if nivel == "carga" else 1
    rds = instancias_rds * (p["rds_t4g_micro_hora"] * HORAS_DIA + p["rds_gb"] * p["rds_gp3_gb_mes"] / DIAS_MES)
    nodos_redis = 2 if nivel == "carga" else 1
    redis = nodos_redis * p["elasticache_t4g_micro_hora"] * HORAS_DIA
    ecr = p["ecr_gb"] * p["ecr_gb_mes"] / DIAS_MES
    logs = p["logs_gb_dia"][nivel] * p["logs_gb_ingerido"]
    descubiertos = sum(1 for s in servicios.values() if s.get("descubrimiento")) * minimo
    otros = (p["route53_zona_mes"] + descubiertos * p["cloudmap_recurso_mes"]) / DIAS_MES

    return {
        "ECS Fargate (cómputo + IPv4 de tareas)": computo + ipv4_tareas,
        "ALB (hora + LCU + 2 IPv4)": alb,
        "RDS (instancia + disco gp3)": rds,
        "ElastiCache Redis": redis,
        "ECR": ecr,
        "CloudWatch Logs": logs,
        "Otros (zona privada, Cloud Map, S3)": otros,
        "Video (S3 + CloudFront)": video(p),
    }


def apagado(p, borra_redis=False):
    return {
        "ECS Fargate (cómputo + IPv4 de tareas)": 0.0,
        "ALB (hora + LCU + 2 IPv4)": 0.0,
        "RDS (instancia + disco gp3)": p["rds_gb"] * p["rds_gp3_gb_mes"] / DIAS_MES,
        "ElastiCache Redis": 0.0 if borra_redis else p["elasticache_t4g_micro_hora"] * HORAS_DIA,
        "ECR": p["ecr_gb"] * p["ecr_gb_mes"] / DIAS_MES,
        "CloudWatch Logs": 0.0,
        "Otros (zona privada, Cloud Map, S3)": p["route53_zona_mes"] / DIAS_MES,
        "Video (S3 + CloudFront)": video(p),
    }


def usd(x):
    return f"{x:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


def main():
    precios = cargar(sys.argv[1])
    servicios = {k: v for k, v in cargar(sys.argv[2]).items() if not k.startswith("_")}
    alcance = sys.argv[3] if len(sys.argv) > 3 else "todo"

    if alcance == "actual":  # costo.py … actual <encendido true|false> <nivel> <capacidad> <borra_redis true|false>
        encendido, nivel, capacidad, borra = sys.argv[4], sys.argv[5], sys.argv[6], sys.argv[7] == "true"
        dia = calcular(precios, servicios, nivel, capacidad) if encendido == "true" else apagado(precios, borra)
        print(usd(sum(dia.values())))
        return

    columnas = {
        "Normal Spot": calcular(precios, servicios, "normal", "spot"),
        "Normal on-demand": calcular(precios, servicios, "normal", "on-demand"),
        "Carga Spot": calcular(precios, servicios, "carga", "spot"),
        "Carga on-demand": calcular(precios, servicios, "carga", "on-demand"),
        "Apagado": apagado(precios),
    }
    if alcance == "normal":
        columnas = {k: v for k, v in columnas.items() if not k.startswith("Carga")}
    elif alcance == "carga":
        columnas = {k: v for k, v in columnas.items() if not k.startswith("Normal")}

    print(f"Estimación de costos del entorno demo (US$ por día, us-east-1, precios del {precios['consultado']})")
    print(f"{len(servicios)} contenedores; Spot estimado con {int(precios['fargate_spot_descuento'] * 100)} % de descuento.\n")
    ancho = max(len(k) for k in next(iter(columnas.values())))
    print(" " * ancho + "".join(f"{c:>18}" for c in columnas))
    for fila in next(iter(columnas.values())):
        print(f"{fila:<{ancho}}" + "".join(f"{usd(col[fila]):>18}" for col in columnas.values()))
    totales = {c: sum(v.values()) for c, v in columnas.items()}
    print(f"{'TOTAL por día':<{ancho}}" + "".join(f"{usd(t):>18}" for t in totales.values()))
    print(f"{'Si quedara 24 h × 30 días':<{ancho}}" + "".join(f"{usd(t * DIAS_MES):>18}" for t in totales.values()))

    off = sum(apagado(precios).values())
    off_sin_redis = sum(apagado(precios, borra_redis=True).values())
    ns = sum(calcular(precios, servicios, "normal", "spot").values())
    nd = sum(calcular(precios, servicios, "normal", "on-demand").values())
    print(f"\nVideo: {precios['videos_gb']} GB estimados en S3; CloudFront en nivel gratuito ({precios['cloudfront_nivel_gratuito']}).")
    print(f"Apagado borrando también Redis: {usd(off_sin_redis)} por día.")
    print("\nEjemplo: 8 días encendidos en un mes de 30 (el resto apagado)")
    print(f"  8 × 24 h en Spot ................................ US$ {usd(8 * ns + 22 * off)}")
    print(f"  7 días Spot + 1 día de sustentación on-demand ... US$ {usd(7 * ns + nd + 22 * off)}")
    print(f"  8 × 10 h en Spot (apagando cada noche) .......... US$ {usd(80 * ns / 24 + 640 * off / 24)}")
    print(f"  8 × 24 h en on-demand ........................... US$ {usd(8 * nd + 22 * off)}")
    print("\nPara borrar todo: infra/aws/scripts/elearning.sh destruir")


if __name__ == "__main__":
    main()
