# Eventa - Event Ticket Booking Platform
## Project Features Report

**Submitted to:**
Sudhir Dhage Sir

**Submitted by:**
*   RACHIT CHHEDA (2024301004)
*   TAnay Patel (2023300167)
*   Pranay Sanap (2024301023)

---

## 1. Executive Summary

Eventa is a comprehensive, production-ready backend for an event ticket booking platform. It allows users to discover events, book specific seats with real-time concurrency handling, manage tickets, and transfer or resell them. For organizers, it provides powerful tools for event management, sales tracking, and secure entry validation via QR scanning. The system is built with a microservices-inspired architecture using modern technologies to ensure scalability, security, and performance.

---

## 2. Comprehensive Feature List

### 🔐 Authentication & Security
*   **Role-Based Access Control (RBAC)**: Distinct permissions for Users, Organizers, and Admins.
*   **Secure Authentication**: JWT-based stateless authentication with bcrypt password hashing.
*   **Profile Management**: Comprehensive profile update and password change functionalities.

### 📅 Event Management
*   **Full Lifecycle Management**: Create, read, update, and delete events with support for status tracking (DRAFT, PUBLISHED, CANCELLED, COMPLETED).
*   **Categorization**: Events organized by city and category (Concerts, Sports, Workshops, etc.).
*   **Performance Metrics**: Tracking of event popularity to drive trending algorithms.

### 💺 Advanced Booking System
*   **Real-Time Concurrency**: Robust race condition handling using Redis locks to prevent double-booking.
*   **Seat Lifecycle State Machine**: 
    1.  **Available**: Open for booking.
    2.  **Soft Lock (Selection)**: Temporary hold while user selects seats.
    3.  **Hard Lock (Payment)**: Extended hold during payment processing.
    4.  **Sold**: Permanently confirmed upon successful payment.
*   **Automatic Releases**: Background jobs automatically release expired locks to maximize inventory availability.

### 💳 Payments & Transactions
*   **Secure Integration**: Ready-to-use architecture for payment gateways (Polar/Stripe) with webhook handling for payment confirmation.
*   **Idempotency**: Duplicate payment prevention and transaction consistency.
*   **Atomic Transactions**: innovative "Money Out = Ticket In" guarantee using database transactions.

### 🎫 Smart Ticketing
*   **Dynamic generation**: Automatic ticket creation upon confirmed payment.
*   **Security Locking**: Tickets remain unlocked until 24 hours before the event, at which point unique QR codes are generated.
*   **Anti-Scalping**: Ticket transfer and Marketplace resale features are automatically disabled 24 hours before the event.
*   **QR Security**: Server-signed, single-use QR codes that cannot be screenshotted or reused.

### 🔄 Transfers & Marketplace
*   **Peer-to-Peer Transfer**: Secure system to transfer tickets between users via email.
*   **Integrated Marketplace**: Users can list unwanted tickets for resale.
*   **Fraud Prevention**: When a ticket is resold/transferred, the old ticket is invalidated and a brand new ticket ID is issued to the buyer.

### 🔍 intelligent Search
*   **Hybrid Search Engine**:
    *   **Primary**: MeiliSearch for instant, typo-tolerant, relevant results.
    *   **Fallback**: PostgreSQL full-text search ensures reliability if the search engine is down.
*   **Advanced Filtering**: Filter by date, city, category, and price.
*   **Autocomplete**: Real-time search suggestions.

### 🔔 Notifications & Real-Time Updates
*   **Multi-Channel Alerts**: In-app notifications and email integration.
*   **Triggers**: Account updates, booking confirmations, transfers, marketplace sales, and event reminders.
*   **Queue-Based Architecture**: Uses BullMQ and Redis to handle notifications asynchronously, ensuring high API performance.

### 📱 Organizer Tools
*   **Entry Scanning**: Dedicated API for scanning user tickets at the venue.
*   **Real-Time Stats**: Live dashbaord for check-ins and sales.
*   **Audit Logs**: Complete history of ticket scans and validations.

---

## 3. Technical Architecture & Highlights

### Core Technology Stack
*   **Runtime**: Node.js (Express.js)
*   **Database**: PostgreSQL (Primary Data), Redis (Caching & Locking)
*   **Search**: MeiliSearch
*   **Queue System**: BullMQ
*   **Validation**: Zod/Express-validator

### Key Technical Achievements
1.  **Asynchronous Processing**: Heavy tasks (emails, notifications) are offloaded to background queues, keeping the user interface snappy.
2.  **Fault Tolerance**: The search system gracefully degrades to database search if the search engine fails.
3.  **Data Integrity**: Use of Row-Level Locking (`SELECT ... FOR UPDATE`) in the wallet and booking modules ensures financial accuracy.
4.  **Scalable Jobs**: Background workers independently handle seat releases, ticket locking, and notifications.

---

## 4. Conclusion

This project represents a complete, professional-grade solution for event ticketing. It addresses complex real-world challenges like concurrency, search relevance, and secure entry validation, demonstrating a high level of technical proficiency and architectural planning.
