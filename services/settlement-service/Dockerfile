# syntax=docker/dockerfile:1

FROM eclipse-temurin:25-jdk AS builder
WORKDIR /src

COPY pom.xml mvnw ./
COPY .mvn ./.mvn
RUN sed -i 's/\r$//' mvnw && chmod +x mvnw
RUN ./mvnw -B dependency:go-offline

COPY src ./src
RUN ./mvnw -B package -DskipTests

FROM eclipse-temurin:25-jre AS runtime
WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system appgroup && useradd --system --gid appgroup appuser
COPY --from=builder --chown=appuser:appgroup /src/target/settlement-service-0.1.0.jar /app/app.jar

USER appuser

ENV PORT=8083

EXPOSE 8083

ENTRYPOINT ["java", "-jar", "/app/app.jar"]
