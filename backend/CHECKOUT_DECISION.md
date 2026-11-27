# Checkout concurrency decision
- Problem: 50 buyers on 10 units product gave 50 sales, stock -40
- Options: row lock, serialize, conditional decrement (chosen: conditional decrement)
- Carts: opposite lock order starved the pool, Fix: lock by product id and not a bigger pool or increasing the timeout
- Result: single 10 sold, multi 10 sold, p95 all under 500 ms
- Next: stock reservation