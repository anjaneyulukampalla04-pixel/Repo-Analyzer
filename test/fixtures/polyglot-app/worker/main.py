from worker.scorer import compute_score

@app.post("/infer")
def infer_endpoint(payload):
    return compute_score(payload)
