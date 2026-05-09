# 📚 Literature Review & Research Gap Analysis

**Project:** Eventa - Event Ticket Booking Platform  
**Focus:** Microservices, Distributed Systems, and Intelligent Auto-scaling

---

## 📄 Literature Review Summary

### Paper 1: Microservices Architecture in Cloud-Native Applications
**Publication:** International Journal of Advanced Research and Interdisciplinary Scientific Endeavours, 2024  
**Topic:** Service decomposition, Inter-service communication, Design patterns (Saga, CQRS), and Scalability.

**Key Findings:**
*   Microservices improve scalability and fault isolation.
*   Patterns like API Gateway and Circuit Breaker are essential for resilience.
*   Database-per-service improves independence but challenges data consistency.

**⚠️ Identified Gap:**
*   Focus is mostly theoretical.
*   Lacks detailed integration of Message Queues + Caching + Auto-scaling.
*   Does not address intelligent scaling based on workload behavior.

### Paper 2: Enhancing Distributed Systems with Message Queues
**Publication:** Journal of Electrical Systems, 2025  
**Topic:** Messaging systems (Kafka, RabbitMQ, SQS), DLQ, and Asynchronous processing.

**Key Findings:**
*   Message queues enhance fault tolerance and decoupling.
*   DLQs (Dead Letter Queues) improve reliability.
*   Asynchronous processing prevents bottlenecks.

**⚠️ Identified Gap:**
*   Focuses only on the messaging layer.
*   No integration with Caching or Auto-scaling strategies.
*   Lacks workload-based dynamic optimization.

### Paper 3: Designing Resilient Systems: A Guide to Distributed Caching
**Publication:** IJERT, 2025  
**Topic:** Distributed caching (Redis, Memcached), Validation strategies, and Partitioning.

**Key Findings:**
*   Caching significantly reduces database load and latency.
*   Must be integrated with the database, not replace it.
*   Cache partitioning improves scalability.

**⚠️ Identified Gap:**
*   Focuses only on performance optimization.
*   Does not integrate cache-aware auto-scaling or queue coordination.
*   No intelligent dynamic scaling tied to cache hit/miss patterns.

### Paper 4: Auto-scaling Approaches for Cloud-native Applications
**Publication:** arXiv Survey, 2025  
**Topic:** Kubernetes HPA/VPA, ML-based scaling, and SLA optimization.

**Key Findings:**
*   Traditional HPA/VPA are limited; behavior modeling is critical.
*   ML-based scaling improves prediction.
*   Need for dependency-aware scaling to balance Cost, Performance, and SLA.

**⚠️ Identified Gap:**
*   Mostly survey-based (not implementation-focused).
*   Does not combine messaging systems and distributed caching into a unified architecture.

---

## 🚨 Common Research Gap

Across all reviewed literature, we observed a distinct lack of integration:

| Component | Covered Individually | Integrated Together? |
| :--- | :---: | :---: |
| **Microservices** | ✅ | ❌ |
| **Message Queues** | ✅ | ❌ |
| **Distributed Cache** | ✅ | ❌ |
| **Auto-scaling** | ✅ | ❌ |
| **Dependency-aware Scaling** | Partial | ❌ |

**🔴 Major Gap:**
There is no unified architecture that **integrates Microservices + Message Queues + Distributed Caching + Intelligent Auto-Scaling** to perform real-time, workload-aware scaling while optimizing for Cost, Performance, and SLAs simultaneously.

---

## 🚀 How Eventa Solves This Gap

Our application implements a **Unified Cloud-Native Architecture** that addresses these shortcomings through:

### ✅ 1. Queue-Aware Scaling
Unlike traditional CPU-based scaling, our system scales based on:
*   **Queue Length**: Monitoring BullMQ job counts.
*   **Processing Delay**: Tracking message latency.
*   **Throughput**: Preventing backlogs before they affect users.

### ✅ 2. Cache-Aware Optimization
We explicitly monitor and react to cache performance:
*   **Cache Hit Ratio**: If cache misses increase, we dynamically scale read-heavy services.
*   **Latency Monitoring**: ensuring high-speed data retrieval.

### ✅ 3. Dependency-Aware Microservice Scaling
Instead of scaling services in isolation, we:
*   Analyze the **service invocation graph**.
*   Scale **dependent services together** to prevent shifting bottlenecks from one service to another.

### ✅ 4. SLA & Cost Balanced Scaling
We optimize for **Resource Efficiency** and **SLA Assurance** using a hybrid scaling approach that models workload behavior to minimize infrastructure costs while maintaining high availability.

### ✅ 5. End-to-End Resilient System
By integrating these layers, Eventa ensures:
*   Fault Isolation
*   High Availability
*   Load Balancing
*   Reduced Latency
