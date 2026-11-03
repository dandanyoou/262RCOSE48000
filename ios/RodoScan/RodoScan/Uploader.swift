import Foundation

enum UploadError: LocalizedError {
    case invalidURL
    case server(String)
    case invalidResponse

    var errorDescription: String? {
        switch self {
        case .invalidURL: return "서버 주소가 올바르지 않습니다."
        case .server(let message): return message
        case .invalidResponse: return "서버 응답을 해석할 수 없습니다."
        }
    }
}

struct UploadSuccess {
    let scanId: Int
    let redirectPath: String
}

enum RoomPlanUploader {
    /// Flask의 /scan/upload_roomplan으로 multipart/form-data 업로드.
    static func upload(
        serverBaseURL: String,
        name: String,
        roomJSON: Data,
        completion: @escaping (Result<UploadSuccess, Error>) -> Void
    ) {
        let trimmed = serverBaseURL.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: trimmed + "/scan/upload_roomplan") else {
            completion(.failure(UploadError.invalidURL))
            return
        }

        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        let boundary = "Boundary-\(UUID().uuidString)"
        request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")

        var body = Data()
        func appendFormField(name fieldName: String, value: String) {
            body.append("--\(boundary)\r\n".data(using: .utf8)!)
            body.append("Content-Disposition: form-data; name=\"\(fieldName)\"\r\n\r\n".data(using: .utf8)!)
            body.append("\(value)\r\n".data(using: .utf8)!)
        }
        appendFormField(name: "name", value: name)
        body.append("--\(boundary)\r\n".data(using: .utf8)!)
        body.append("Content-Disposition: form-data; name=\"roomplan\"; filename=\"room.json\"\r\n".data(using: .utf8)!)
        body.append("Content-Type: application/json\r\n\r\n".data(using: .utf8)!)
        body.append(roomJSON)
        body.append("\r\n--\(boundary)--\r\n".data(using: .utf8)!)
        request.httpBody = body

        URLSession.shared.dataTask(with: request) { data, _, error in
            if let error {
                DispatchQueue.main.async { completion(.failure(error)) }
                return
            }
            guard let data,
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
            else {
                DispatchQueue.main.async { completion(.failure(UploadError.invalidResponse)) }
                return
            }
            if let message = json["error"] as? String {
                DispatchQueue.main.async { completion(.failure(UploadError.server(message))) }
                return
            }
            guard let scanId = json["scan_id"] as? Int,
                  let redirect = json["redirect"] as? String
            else {
                DispatchQueue.main.async { completion(.failure(UploadError.invalidResponse)) }
                return
            }
            DispatchQueue.main.async {
                completion(.success(UploadSuccess(scanId: scanId, redirectPath: redirect)))
            }
        }.resume()
    }
}
